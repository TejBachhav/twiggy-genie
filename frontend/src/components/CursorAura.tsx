import { useEffect, useRef } from "react";

/**
 * Smooth GPU-accelerated radial aura following the pointer for subtle spatial depth.
 */
export function CursorAura() {
  const glowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.35;
    let curX = targetX;
    let curY = targetY;
    let rafId = 0;

    const onMove = (e: PointerEvent) => {
      targetX = e.clientX;
      targetY = e.clientY;
    };

    const tick = () => {
      curX += (targetX - curX) * 0.12;
      curY += (targetY - curY) * 0.12;
      if (glowRef.current) {
        glowRef.current.style.transform = `translate3d(${curX - 380}px, ${curY - 380}px, 0)`;
      }
      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    rafId = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* Ambient top-left warm saffron glow */}
      <div className="absolute -top-48 -left-48 w-[540px] h-[540px] rounded-full bg-orange-600/15 blur-[140px]" />
      {/* Ambient bottom-right emerald/indigo counter glow */}
      <div className="absolute -bottom-56 -right-40 w-[520px] h-[520px] rounded-full bg-amber-500/10 blur-[150px]" />
      {/* Cursor-tracked 3D aura spotlight */}
      <div
        ref={glowRef}
        className="w-[760px] h-[760px] rounded-full opacity-60 transition-opacity duration-500"
        style={{
          background:
            "radial-gradient(circle, rgba(249, 115, 22, 0.14) 0%, rgba(251, 146, 60, 0.05) 35%, rgba(0, 0, 0, 0) 70%)",
          willChange: "transform",
        }}
      />
    </div>
  );
}
