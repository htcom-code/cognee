import { useEffect, useState } from "react";

/** Whether the person asked their computer for less movement. */
export function useCalm(): boolean {
  const [calm, setCalm] = useState(() => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const asked = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!asked) return;
    const hear = () => setCalm(asked.matches);
    asked.addEventListener("change", hear);
    return () => asked.removeEventListener("change", hear);
  }, []);
  return calm;
}

interface Spot { x: number; y: number }
export interface Path { a: Spot; b: Spot }
const ROUND = 1400;

/** What lies on lit connections: an arrow that stays, or a dot that goes once from the beginning to the end. */
export function Along({ paths, arrows, passes }: { paths: Path[]; arrows?: boolean; passes?: number }) {
  const calm = useCalm();
  return (
    <>
      {arrows && paths.map(({ a, b }, at) => <path key={at} d="M-5 -5L6 0L-5 5z" className="pointer-events-none fill-primary stroke-surface" transform={`translate(${a.x + (b.x - a.x) * 0.55} ${a.y + (b.y - a.y) * 0.55}) rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI})`} />)}
      {passes !== undefined && !calm && paths.length > 0 && <Passing key={passes} paths={paths} />}
    </>
  );
}

function Passing({ paths }: { paths: Path[] }) {
  const [part, setPart] = useState<number | null>(0);
  useEffect(() => {
    const began = performance.now();
    let next = requestAnimationFrame(function step(at) {
      const gone = Math.max(0, at - began) / ROUND;
      if (gone >= 1) return setPart(null);
      setPart(gone);
      next = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(next);
  }, []);
  return part === null ? null : <g className="pointer-events-none">{paths.map(({ a, b }, at) => <circle key={at} r={4} cx={a.x + (b.x - a.x) * part} cy={a.y + (b.y - a.y) * part} className="fill-foreground stroke-surface" />)}</g>;
}
