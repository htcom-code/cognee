import type { DatasetDetails } from "./types";

/** The most connected entity in the middle, the others around it. Read out as a list. */
export function TopicMap({ topics, topicLinks, label }: Pick<DatasetDetails, "topics" | "topicLinks"> & { label: string }) {
  const around = topics.length - 1;
  const place = new Map(topics.map(({ id }, index) => {
    if (index === 0) return [id, { x: 240, y: 120 }];
    const angle = ((index - 1) / around) * 2 * Math.PI - Math.PI / 5;
    const far = index % 2 ? 1 : 0.78;
    return [id, { x: 240 + Math.cos(angle) * 165 * far, y: 120 + Math.sin(angle) * 84 * far }];
  }));
  const fills = ["fill-primary", "fill-person", "fill-agent", "fill-system"];
  return (
    <svg viewBox="0 0 480 250" role="img" aria-label={`${label}: ${topics.map(({ name }) => name).join(", ")}`} className="w-full">
      {topicLinks.map(([from, to]) => {
        const a = place.get(from), b = place.get(to);
        return a && b && <line key={`${from} ${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-line-strong" strokeWidth="1" />;
      })}
      {topics.map(({ id, name }, index) => {
        const { x, y } = place.get(id)!;
        const size = index === 0 ? 13 : 8;
        return (
          <g key={id}>
            <circle cx={x} cy={y} r={size} className={index === 0 ? fills[0] : fills[1 + (index % 3)]} />
            <text x={x} y={y + size + 15} textAnchor="middle" className="fill-foreground stroke-surface text-caption" strokeWidth="4" paintOrder="stroke">{name}</text>
          </g>
        );
      })}
    </svg>
  );
}
