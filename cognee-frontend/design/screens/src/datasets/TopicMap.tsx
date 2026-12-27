import { cn } from "@cognee-ui/core";
import { useMemo, useRef } from "react";
import { namesThatFit, placeAll } from "../graph/place";
import { useRoom } from "../graph/room";
import type { Contents } from "./work";

/** The first ones hold the picture together, and so they have a name also where it covers a dot. */
const FEW = 10, PAD = 36, ALWAYS = 4;
/** What comes first is the largest. A name that has no room is left out, and shows when its dot is pointed at. Read out as a list of all. */
export function TopicMap({ topics, topicLinks, label }: Pick<Contents, "topics" | "topicLinks"> & { label: string }) {
  const frame = useRef<HTMLDivElement>(null), few = topics.length <= FEW, { wide, high } = useRoom(frame, { wide: 480, high: few ? 256 : 448 });
  const places = useMemo(() => placeAll(topics.map(({ id }) => id), topicLinks.map(([from, to]) => ({ from, to }))), [topics, topicLinks]);
  const dots = topics.map((topic, index) => { const { x, y } = places.get(topic.id)!; return { ...topic, x: PAD + x * (wide - 2 * PAD), y: PAD + y * (high - 2 * PAD), size: index === 0 ? 13 : few ? 8 : 6 }; });
  const spots = new Map(dots.map((dot) => [dot.id, dot])), fills = ["fill-person", "fill-agent", "fill-system"];
  return (
    <div ref={frame} className={cn("w-full overflow-hidden", few ? "h-64" : "h-112")}>
      <svg role="img" aria-label={`${label}: ${topics.map(({ name }) => name).join(", ")}`} width={wide} height={high} className="block">
        {topicLinks.map(([from, to]) => { const a = spots.get(from), b = spots.get(to); return a && b && <line key={`${from} ${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-line-strong" strokeWidth="1" opacity={few ? 1 : 0.55} />; })}
        {dots.map(({ id, name, x, y, size }, index) => <circle key={id} cx={x} cy={y} r={size} strokeWidth="1" className={cn("stroke-surface", index === 0 ? "fill-primary" : fills[index % 3])}><title>{name}</title></circle>)}
        {namesThatFit(dots.map((dot, index) => ({ ...dot, must: index < ALWAYS ? "dots" as const : undefined })), dots, wide, high).map(({ id, x, y, name }) => <text key={id} x={x} y={y} textAnchor="middle" strokeWidth="4" paintOrder="stroke" className="pointer-events-none fill-foreground stroke-surface text-caption">{name}</text>)}
      </svg>
    </div>
  );
}
