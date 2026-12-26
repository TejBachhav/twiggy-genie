from __future__ import annotations

import asyncio
import io
import os
import re
import tempfile
import threading
import wave
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

if TYPE_CHECKING:
    import numpy as np

from backend.app.core.auth import get_current_user
from backend.app.core.config import get_settings
from backend.app.db.models import User

router = APIRouter(tags=["voice"])

ALLOWED_VOICES = {"Aoede", "Kore", "Puck", "Charon", "Zephyr", "Fenrir"}
TTS_MODEL_CHAIN = (
    "gemini-3.8-flash-lite-tts",
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
    "gemini-2.5-pro-preview-tts",
)
WHISPER_DOMAIN_PROMPT = (
    "Twiggy Genie food order: Mysore Masala Dosa, Rava Upma, Paneer Biryani, Chaat Hub, "
    "Sweet Corner, Kadai Paneer, spicy, veg, jain, rupees, peanut, add, order, confirm, cancel."
)


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2500)
    tts_text: Optional[str] = Field(default=None, max_length=2500)
    voice: Literal["Aoede", "Kore", "Puck", "Charon", "Zephyr", "Fenrir"] = "Zephyr"
    hinglish: bool = False
    user_prompt: Optional[str] = Field(default=None, max_length=500)
    skip_summarize: bool = False


@lru_cache(maxsize=4)
def _get_genai_client(api_key: str):
    from google import genai

    return genai.Client(api_key=api_key)


def prepare_conversational_speech(text: str) -> str:
    """Clean markdown, IDs, and symbols into speech-ready text."""
    cleaned = text or ""
    cleaned = re.sub(r"```[\s\S]*?```", " ", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
    cleaned = re.sub(r"\*([^*]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"^#{1,6}\s*", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"\([RD]\d{3,4}\)", "", cleaned)
    cleaned = re.sub(r"\s*\((?:Regular|Half|Full|Combo|Special|Budget[^)]*|[^)]*Spice Level[^)]*)\)", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\[([^\]]+)\]", r", \1,", cleaned)
    cleaned = re.sub(r"₹\s*(\d+(?:,\d+)*)", lambda m: f"{m.group(1).replace(',', '')} rupees", cleaned)
    cleaned = re.sub(r"\b(\d+)\s*mins?\b", r"\1 minutes", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b(\d+)\s*m\b", r"\1 minutes", cleaned)
    cleaned = re.sub(r"\bx(\d+)\b", r"\1", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b(\d+)x\b", r"\1", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\n\s*[-•*]\s*", ". ", cleaned)
    cleaned = re.sub(r"\n+", ". ", cleaned)
    cleaned = re.sub(r":\s*\.", ".", cleaned)
    cleaned = re.sub(r"([.!?])\s*\.", r"\1", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    if len(cleaned) > 500:
        cut = cleaned[:500]
        last_period = max(cut.rfind(". "), cut.rfind("? "), cut.rfind("! "))
        cleaned = cut[: last_period + 1] if last_period > 150 else cut.rsplit(" ", 1)[0] + "..."
    return cleaned


_HINGLISH_TTS_PHRASES: tuple[tuple[str, str], ...] = (
    (r"\bkar\s+doon\b", "कर दूँ"),
    (r"\bkar\s+du\b", "कर दूँ"),
    (r"\bkar\s+do\b", "कर दो"),
    (r"\bkardo\b", "कर दो"),
    (r"\bke\s+andar\b", "के अंदर"),
    (r"\bke\s+liye\b", "के लिए"),
    (r"\bmangwa\s+do\b", "मंगवा दो"),
    (r"\bkya\b", "क्या"),
    (r"\bmain\b", "मैं"),
    (r"\bmein\b", "में"),
    (r"\bhaanji\b", "हाँ जी"),
    (r"\bhaan\b", "हाँ"),
    (r"\bnahi\b", "नहीं"),
    (r"\bbilkul\b", "बिल्कुल"),
    (r"\bbhai\b", "भाई"),
    (r"\byaar\b", "यार"),
    (r"\bchahiye\b", "चाहिए"),
    (r"\bjaldi\b", "जल्दी"),
    (r"\bmast\b", "मस्त"),
    (r"\bbadhia\b", "बढ़िया"),
    (r"\bbadhiya\b", "बढ़िया"),
    (r"\baur\b", "और"),
    (r"\bse\b", "से"),
    (r"\bka\b", "का"),
    (r"\bki\b", "की"),
    (r"\bke\b", "के"),
    (r"\bhai\b", "है"),
    (r"\bhain\b", "हैं"),
    (r"\btoh\b", "तो"),
    (r"\brupees\b", "रुपये"),
)


def fallback_hinglish_to_devanagari(text: str) -> str:
    """Convert common Roman Hinglish grammar words to Devanagari when LLM translation is skipped."""
    if not text or re.search(r"[\u0900-\u097F]", text):
        return text
    out = text
    for pat, repl in _HINGLISH_TTS_PHRASES:
        out = re.sub(pat, repl, out, flags=re.IGNORECASE)
    return out


def condense_speech_fallback(raw_text: str) -> str:
    """Ultra-short deterministic recap fallback (<=10 words) so TTS never reads full screen text."""
    cleaned = prepare_conversational_speech(raw_text)
    cleaned = re.sub(r"\([^)]*\)", "", cleaned)
    cleaned = re.sub(r"^Here (?:are|is) [^:]+:\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    words = cleaned.split()
    if len(words) <= 10:
        return cleaned
    first_sent = re.split(r"(?<=[.!?])\s+", cleaned)[0]
    first_words = first_sent.split()
    if len(first_words) <= 10:
        return first_sent
    return " ".join(first_words[:9]).rstrip(",;:") + "—take a look!"


def build_instant_tool_recap(
    tool_traces: list[dict[str, Any]],
    cart: dict[str, Any],
    hinglish: bool,
) -> Optional[tuple[str, str]]:
    """Zero-latency (0ms) small human recap derived directly from tool actions & cart state."""
    if not tool_traces:
        return None

    errors = [str(tc.get("error") or "") for tc in tool_traces if tc.get("error")]
    tools_ok = [str(tc.get("tool") or "") for tc in tool_traces if not tc.get("error")]

    if "HIGH_VALUE_DOUBLE_CONFIRM_REQUIRED" in errors or cart.get("exceeds_2000_threshold"):
        if hinglish:
            return ("Do hazar se zyada hai—confirm kar doon?", "दो हजार से ज्यादा है — confirm कर दूँ?")
        return ("Heads up, over 2,000 rupees—confirm again?", "Heads up, over 2,000 rupees—confirm again?")

    if any(e in errors for e in ("ALLERGEN_VIOLATION", "DIET_VIOLATION", "RESTAURANT_CLOSED")):
        if hinglish:
            return ("Unsafe item block kiya—safe picks dekh lo!", "Unsafe item block किया — safe picks देख लो!")
        return ("Blocked an unsafe item—safe picks are up!", "Blocked an unsafe item—safe picks are up!")

    if "place_order" in tools_ok:
        if hinglish:
            return ("Order place ho gaya—kitchen lag gayi hai!", "Order place हो गया — kitchen लग गई है!")
        return ("Order's placed! Kitchen is on it.", "Order's placed! Kitchen is on it.")

    if "cancel_order" in tools_ok:
        if hinglish:
            return ("Done, aapka order cancel kar diya.", "Done, आपका order cancel कर दिया।")
        return ("Got it, cancelled your order.", "Got it, cancelled your order.")

    if "preview_order" in tools_ok:
        if cart.get("exceeds_user_budget"):
            if hinglish:
                return ("Preview ready hai, par budget se upar hai!", "Preview ready है, पर budget से ऊपर है!")
            return ("Preview's ready, though it's over budget!", "Preview's ready, though it's over budget!")
        if hinglish:
            return ("Preview ready hai—bas confirm kar do!", "Preview ready है — बस confirm कर दो!")
        return ("Preview's ready—say yes to order!", "Preview's ready—say yes to order!")

    if "add_to_cart" in tools_ok:
        if cart.get("exceeds_user_budget"):
            if hinglish:
                return ("Add ho gaya—par budget se upar jaa raha hai!", "Add हो गया — पर budget से ऊपर जा रहा है!")
            return ("Added! Careful, you're over budget now.", "Added! Careful, you're over budget now.")
        if hinglish:
            return ("Cart update ho gaya—ek baar dekh lo!", "Cart update हो गया — एक बार देख लो!")
        return ("Cart's updated—check it out!", "Cart's updated—check it out!")

    # Search or menu lookup
    for tc in reversed(tool_traces):
        if tc.get("error") or not tc.get("result"):
            continue
        if tc.get("tool") == "search_restaurants":
            rests = tc["result"].get("restaurants") or []
            n = len(rests)
            if n == 0:
                return (
                    ("Exact match nahi mila—options dekh lo!", "Exact match नहीं मिला — options देख लो!")
                    if hinglish
                    else ("No exact match—check alternatives shown!", "No exact match—check alternatives shown!")
                )
            if hinglish:
                return (f"{n} badhiya picks nikaale hain—dekh lo!", f"{n} बढ़िया picks निकाले हैं — देख लो!")
            return (f"Found {n} tasty picks—take a look!", f"Found {n} tasty picks—take a look!")
        if tc.get("tool") == "get_menu":
            dishes = [d for d in (tc["result"].get("dishes") or []) if d.get("safe_for_user") is not False]
            if not dishes:
                return (
                    ("Is menu mein safe match nahi mila.", "इस menu में safe match नहीं मिला।")
                    if hinglish
                    else ("No safe dishes matched here.", "No safe dishes matched here.")
                )
            if hinglish:
                return ("Safe menu options nikaale hain—dekh lo!", "Safe menu options निकाले हैं — देख लो!")
            return ("Menu picks are up—take a quick look!", "Menu picks are up—take a quick look!")
        if tc.get("tool") == "track_order":
            if hinglish:
                return ("Live order status screen pe check karo!", "Live order status screen पर check करो!")
            return ("Updated order tracker is on screen!", "Updated order tracker is on screen!")

    return None


def _parse_caption_and_speak(raw_output: str, hinglish: bool) -> tuple[str, str]:
    text = (raw_output or "").strip().strip('"')
    if not hinglish:
        cleaned = prepare_conversational_speech(text)
        return cleaned, cleaned

    cap_match = re.search(r"CAPTION\s*:\s*(.+)", text, re.IGNORECASE)
    spk_match = re.search(r"SPEAK\s*:\s*(.+)", text, re.IGNORECASE)
    caption = prepare_conversational_speech((cap_match.group(1) if cap_match else text).splitlines()[0].strip().strip('"'))
    speak = prepare_conversational_speech((spk_match.group(1) if spk_match else caption).splitlines()[0].strip().strip('"'))
    return caption, speak or caption


async def rewrite_for_expressive_speech_pair(
    client: object,
    raw_text: str,
    hinglish: bool,
    user_prompt: Optional[str] = None,
) -> tuple[str, str]:
    """Return `(caption_text, tts_text)` condensed to <=18 natural words using Gemini 3.5 Flash.

    In Hinglish mode, `caption_text` stays readable Roman Hinglish while `tts_text` uses
    Devanagari for Hindi connectors so neural TTS speaks Hindi+English fluidly instead of spelling letters.
    """
    prepared = prepare_conversational_speech(raw_text)
    if not hinglish and len(prepared) <= 32 and not re.search(r"(\n|\b1\.|:)", raw_text or ""):
        return prepared, prepared

    settings = get_settings()
    user_ctx = f"User just asked: {user_prompt.strip()}\n" if user_prompt and user_prompt.strip() else ""

    if hinglish:
        prompt = (
            "The user can ALREADY read the full reply on screen.\n"
            "Give ONLY a tiny 5 to 9 word spoken recap/reaction in warm Hinglish—NEVER read dish lists, prices, or prompt constraints.\n"
            "Output EXACTLY two lines:\n"
            "CAPTION: <short Roman Hinglish, e.g. 'Teen spicy picks ready hain—dekh lo!'>\n"
            "SPEAK: <same tiny sentence with Hindi in Devanagari & English words in English, e.g. 'तीन spicy picks ready हैं — देख लो!'>\n\n"
            f"{user_ctx}"
            f"Reply on screen:\n{raw_text}\n"
        )
    else:
        prompt = (
            "The user can ALREADY read the full reply on screen.\n"
            "Give ONLY a tiny 5 to 9 word spoken recap or reaction like a friendly human buddy—faster than reading!\n"
            "Rules:\n"
            "- NEVER read prices, item lists, ratings, or repeat the user's request.\n"
            "- Examples: 'Found two spicy picks—take a look!', 'Preview is ready—just confirm!', 'Heads up, that puts you over budget!'.\n\n"
            f"{user_ctx}"
            f"Reply on screen:\n{raw_text}\n\n"
            "5-9 word spoken recap:"
        )

    from google.genai import types

    model_name = settings.GEMINI_MODEL or "gemini-3.5-flash-lite"
    try:
        resp = await asyncio.wait_for(
            client.aio.models.generate_content(  # type: ignore[attr-defined]
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(temperature=0.55, max_output_tokens=70),
            ),
            timeout=2.2,
        )
        raw_out = (resp.text or "").strip()
        if raw_out and len(raw_out) >= 4:
            cap, spk = _parse_caption_and_speak(raw_out, hinglish=hinglish)
            if hinglish and not re.search(r"[\u0900-\u097F]", spk):
                spk = fallback_hinglish_to_devanagari(cap)
            return cap, spk
    except Exception:
        pass

    short = condense_speech_fallback(raw_text)
    return short, (fallback_hinglish_to_devanagari(short) if hinglish else short)


async def rewrite_for_expressive_speech(
    client: object,
    raw_text: str,
    hinglish: bool,
    user_prompt: Optional[str] = None,
) -> str:
    caption, _speak = await rewrite_for_expressive_speech_pair(
        client,
        raw_text,
        hinglish=hinglish,
        user_prompt=user_prompt,
    )
    return caption


async def roman_hinglish_to_tts_script(client: object, roman_text: str) -> str:
    """Convert short Roman Hinglish into Devanagari-Hindi + English-dish mixed script for fluent TTS."""
    if not roman_text or re.search(r"[\u0900-\u097F]", roman_text):
        return roman_text
    settings = get_settings()
    model_name = settings.GEMINI_MODEL or "gemini-3.5-flash-lite"
    prompt = (
        "Convert ONLY Hindi words in this short Hinglish sentence to natural Devanagari Hindi script, "
        "keeping restaurant names, dish names, English food words, and numbers as-is so TTS pronounces them fluently.\n"
        f"Input: {roman_text}\n"
        "Output:"
    )
    try:
        from google.genai import types

        resp = await asyncio.wait_for(
            client.aio.models.generate_content(  # type: ignore[attr-defined]
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(temperature=0.2, max_output_tokens=100),
            ),
            timeout=3.0,
        )
        out = (resp.text or "").strip().strip('"')
        if out and len(out) >= 4:
            return prepare_conversational_speech(out)
    except Exception:
        pass
    return roman_text


def _decode_audio_to_16k_mono(raw_bytes: bytes) -> "np.ndarray":
    """Decode browser WebM/Opus/OGG/MP4/WAV bytes in memory to 16kHz float32 mono PCM using PyAV."""
    import av
    import numpy as np

    def _decode_container(src: Any) -> np.ndarray:
        with av.open(src) as container:
            resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
            chunks: list[np.ndarray] = []
            for frame in container.decode(audio=0):
                for rf in resampler.resample(frame):
                    chunks.append(rf.to_ndarray().reshape(-1))
            for rf in resampler.resample(None):
                chunks.append(rf.to_ndarray().reshape(-1))
        return np.concatenate(chunks).astype(np.float32) if chunks else np.zeros(0, dtype=np.float32)

    try:
        return _decode_container(io.BytesIO(raw_bytes))
    except Exception:
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tf:
            tf.write(raw_bytes)
            tmp_path = tf.name
        try:
            return _decode_container(tmp_path)
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


_WHISPER_LOCK = threading.Lock()


@lru_cache(maxsize=1)
def _get_whisper_model():
    try:
        from faster_whisper import WhisperModel

        fw = WhisperModel(
            "small",
            device="cpu",
            compute_type="int8",
            cpu_threads=4,
            local_files_only=True,
        )
        return ("faster-whisper", fw, "faster-whisper-small-int8")
    except Exception:
        pass

    import whisper

    for model_name in ("base", "small"):
        try:
            return ("openai-whisper", whisper.load_model(model_name, device="cpu"), f"whisper-{model_name}")
        except Exception:
            continue
    raise RuntimeError("No Whisper model could be loaded.")


def warmup_whisper_model() -> None:
    if not get_settings().ENABLE_LOCAL_WHISPER:
        return
    try:
        _get_whisper_model()
    except Exception:
        pass


def _transcribe_with_whisper_sync(audio_arr: "np.ndarray", hinglish: bool) -> dict[str, Any]:
    import numpy as np

    clean_arr = np.nan_to_num(audio_arr, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)
    if clean_arr.size < 4000 or float(np.sqrt(np.mean(np.square(clean_arr)))) < 0.002:
        return {"text": "", "language": "en", "hinglish": hinglish, "engine": "whisper-silent"}

    backend_kind, model, engine_name = _get_whisper_model()
    with _WHISPER_LOCK:
        if backend_kind == "faster-whisper":
            segs, _ = model.transcribe(
                clean_arr,
                language="en",
                initial_prompt=WHISPER_DOMAIN_PROMPT,
                beam_size=1,
                best_of=1,
                temperature=0.0,
                without_timestamps=True,
                condition_on_previous_text=False,
                vad_filter=False,
            )
            raw_text = " ".join(s.text.strip() for s in segs)
        else:
            res = model.transcribe(
                clean_arr,
                language="en",
                initial_prompt=WHISPER_DOMAIN_PROMPT,
                beam_size=1,
                best_of=1,
                temperature=0.0,
                condition_on_previous_text=False,
                fp16=False,
            )
            raw_text = str(res.get("text") or "")

    text = re.sub(r"\s{2,}", " ", raw_text).strip()
    return {
        "text": text,
        "language": "en",
        "hinglish": hinglish,
        "engine": engine_name,
    }


def pcm_l16_to_wav(pcm_bytes: bytes, sample_rate: int = 24000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


async def _transcribe_with_gemini_fallback(
    raw_bytes: bytes,
    mime_type: str,
    hinglish: bool,
) -> dict[str, Any]:
    """Lightweight cloud STT fallback when local Whisper/PyAV aren't installed (e.g. slim Docker)."""
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("Local Whisper unavailable and GEMINI_API_KEY not set.")

    from google.genai import types

    client = _get_genai_client(settings.GEMINI_API_KEY)
    prompt = (
        "Transcribe this food ordering audio cleanly in Roman Hinglish or English (never output Devanagari or Urdu script). "
        "Return ONLY the spoken words; return an empty string if silent."
        if hinglish
        else "Transcribe this food ordering audio verbatim in English. Return ONLY the spoken words; return an empty string if silent."
    )
    clean_mime = (mime_type or "audio/webm").split(";")[0].strip() or "audio/webm"
    for mdl in ("gemini-3.5-transcribe", settings.GEMINI_MODEL or "gemini-3.5-flash-lite"):
        try:
            resp = await asyncio.wait_for(
                client.aio.models.generate_content(
                    model=mdl,
                    contents=[types.Part.from_bytes(data=raw_bytes, mime_type=clean_mime), prompt],
                    config=types.GenerateContentConfig(temperature=0.0, max_output_tokens=100),
                ),
                timeout=8.0,
            )
            txt = re.sub(r"\s{2,}", " ", (resp.text or "")).strip()
            return {"text": txt, "language": "en", "hinglish": hinglish, "engine": mdl}
        except Exception:
            continue
    raise RuntimeError("Cloud STT models failed.")


@router.post("/api/voice/transcribe")
async def transcribe_voice(
    audio: UploadFile = File(...),
    hinglish: bool = Form(default=False),
    _user: User = Depends(get_current_user),
):
    raw_bytes = await audio.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty audio upload.")

    if not get_settings().ENABLE_LOCAL_WHISPER:
        try:
            return await _transcribe_with_gemini_fallback(
                raw_bytes,
                audio.content_type or "audio/webm",
                hinglish=hinglish,
            )
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Voice transcription unavailable: {exc}") from exc

    try:
        audio_arr = await asyncio.to_thread(_decode_audio_to_16k_mono, raw_bytes)
        return await asyncio.to_thread(_transcribe_with_whisper_sync, audio_arr, hinglish)
    except ImportError:
        try:
            return await _transcribe_with_gemini_fallback(
                raw_bytes,
                audio.content_type or "audio/webm",
                hinglish=hinglish,
            )
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Voice transcription unavailable: {exc}") from exc
    except Exception as exc:
        if "av" in str(exc).lower() or "whisper" in str(exc).lower():
            try:
                return await _transcribe_with_gemini_fallback(
                    raw_bytes,
                    audio.content_type or "audio/webm",
                    hinglish=hinglish,
                )
            except Exception:
                pass
        status_code = 400 if "decode" in str(exc).lower() or "invalid" in str(exc).lower() else 500
        raise HTTPException(status_code=status_code, detail=f"Whisper transcription failed: {exc}") from exc


async def _synthesize_live_native_audio(client: object, spoken: str, voice_name: str) -> bytes | None:
    """Fallback to Gemini Live Native Audio WebSocket if REST TTS models hit quota."""
    from google.genai import types

    try:
        async with client.aio.live.connect(  # type: ignore[attr-defined]
            model="gemini-2.5-flash-native-audio-latest",
            config=types.LiveConnectConfig(
                response_modalities=["AUDIO"],
                speech_config=types.SpeechConfig(
                    voice_config=types.VoiceConfig(
                        prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice_name)
                    )
                ),
                system_instruction=(
                    "You are a warm, upbeat human food buddy. Speak ONLY the exact short sentence provided "
                    "with natural warmth and zero robotic cadence."
                ),
            ),
        ) as session:
            await session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part.from_text(text=spoken)]),
                turn_complete=True,
            )
            chunks = bytearray()
            async for msg in session.receive():
                sc = getattr(msg, "server_content", None)
                if sc and getattr(sc, "model_turn", None):
                    for part in sc.model_turn.parts or []:
                        if getattr(part, "inline_data", None) and part.inline_data.data:
                            chunks.extend(part.inline_data.data)
                if sc and getattr(sc, "turn_complete", False):
                    break
            if chunks:
                return pcm_l16_to_wav(bytes(chunks), sample_rate=24000)
    except Exception:
        return None
    return None


@router.post("/api/voice/tts")
async def synthesize_voice(payload: TTSRequest, _user: User = Depends(get_current_user)):
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not configured for neural voice synthesis.")

    from google.genai import types

    client = _get_genai_client(settings.GEMINI_API_KEY)
    if payload.skip_summarize:
        caption = prepare_conversational_speech(payload.text)
        if payload.tts_text and payload.tts_text.strip():
            spoken = prepare_conversational_speech(payload.tts_text)
            if payload.hinglish and not re.search(r"[\u0900-\u097F]", spoken):
                spoken = fallback_hinglish_to_devanagari(spoken)
        elif payload.hinglish:
            spoken = fallback_hinglish_to_devanagari(await roman_hinglish_to_tts_script(client, caption))
        else:
            spoken = caption
    else:
        caption, spoken = await rewrite_for_expressive_speech_pair(
            client,
            payload.text,
            hinglish=payload.hinglish,
            user_prompt=payload.user_prompt,
        )
    if not spoken:
        raise HTTPException(status_code=400, detail="Nothing to speak.")

    voice_name = payload.voice if payload.voice in ALLOWED_VOICES else "Zephyr"
    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice_name)
            )
        ),
    )

    last_err: Exception | None = None
    for mdl in TTS_MODEL_CHAIN:
        try:
            resp = await asyncio.wait_for(
                client.aio.models.generate_content(
                    model=mdl,
                    contents=spoken,
                    config=config,
                ),
                timeout=6.0,
            )
            parts = resp.candidates[0].content.parts if resp.candidates and resp.candidates[0].content else []
            for p in parts:
                inline = getattr(p, "inline_data", None)
                if inline and getattr(inline, "data", None):
                    mime = getattr(inline, "mime_type", "") or ""
                    raw = inline.data
                    rate_match = re.search(r"rate=(\d+)", mime)
                    rate = int(rate_match.group(1)) if rate_match else 24000
                    wav_bytes = raw if "wav" in mime.lower() else pcm_l16_to_wav(raw, sample_rate=rate)
                    return Response(
                        content=wav_bytes,
                        media_type="audio/wav",
                        headers={"X-Spoken-Text": quote(caption or spoken, safe="")},
                    )
            last_err = RuntimeError(f"Empty audio parts from {mdl}")
        except Exception as exc:
            last_err = exc
            continue

    live_wav = await asyncio.wait_for(_synthesize_live_native_audio(client, spoken, voice_name), timeout=8.0)
    if live_wav:
        return Response(
            content=live_wav,
            media_type="audio/wav",
            headers={"X-Spoken-Text": quote(caption or spoken, safe="")},
        )

    raise HTTPException(status_code=502, detail=f"Voice synthesis failed: {last_err}")
