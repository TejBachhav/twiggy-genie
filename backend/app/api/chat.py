from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.app.core.auth import get_current_user
from backend.app.db.database import SessionLocal, get_db
from backend.app.db.models import ChatSession, User, ensure_utc
from backend.app.schemas import ChatMessageRequest
from backend.app.services.genie_agent import run_genie_turn_sync, stream_genie_turn
from backend.app.services.simulator import format_sse_event

router = APIRouter(tags=["chat"])


@router.get("/api/chat/sessions")
def list_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sessions = list(
        db.scalars(
            select(ChatSession)
            .where(ChatSession.user_id == user.id)
            .order_by(ChatSession.updated_at.desc())
            .limit(20)
        ).all()
    )
    return {
        "sessions": [
            {
                "id": s.id,
                "title": s.title,
                "updated_at": ensure_utc(s.updated_at).isoformat() if s.updated_at else None,
            }
            for s in sessions
        ]
    }


@router.get("/api/chat/sessions/{session_id}")
def get_session(session_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    session = db.scalar(
        select(ChatSession)
        .options(selectinload(ChatSession.messages))
        .where(ChatSession.id == session_id, ChatSession.user_id == user.id)
    )
    if not session:
        raise HTTPException(status_code=404, detail="Chat session not found")
    return {
        "id": session.id,
        "title": session.title,
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "tool_calls": m.tool_calls or [],
                "created_at": ensure_utc(m.created_at).isoformat() if m.created_at else None,
            }
            for m in session.messages
        ],
    }


@router.post("/api/chat/message")
async def chat_message(
    payload: ChatMessageRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    res = await run_genie_turn_sync(
        db=db,
        user=user,
        message=payload.message,
        session_id=payload.session_id,
        language_hint=payload.language_hint,
        voice_mode=payload.voice_mode,
    )
    return {
        "session_id": res.session_id,
        "reply": res.reply,
        "voice_summary": res.voice_summary,
        "voice_tts_text": res.voice_tts_text,
        "tool_calls": res.tool_calls,
        "cart": res.cart,
        "metrics": {
            "tool_call_count": len(res.tool_calls),
            "latency_ms": res.latency_ms,
            "input_tokens": res.input_tokens,
            "output_tokens": res.output_tokens,
            "estimated_cost_usd": res.estimated_cost_usd,
            "model": res.model,
        },
    }


@router.post("/api/chat/stream")
async def chat_stream(
    payload: ChatMessageRequest,
    user: User = Depends(get_current_user),
):
    user_id = user.id

    async def sse_gen():
        try:
            with SessionLocal() as stream_db:
                stream_user = stream_db.get(User, user_id)
                if not stream_user:
                    yield format_sse_event("error", {"message": "User not found"})
                    return
                async for evt_type, evt_data in stream_genie_turn(
                    db=stream_db,
                    user=stream_user,
                    message=payload.message,
                    session_id=payload.session_id,
                    language_hint=payload.language_hint,
                    voice_mode=payload.voice_mode,
                ):
                    yield format_sse_event(evt_type, evt_data)
        except Exception as exc:
            yield format_sse_event("error", {"message": str(exc)})

    return StreamingResponse(
        sse_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
