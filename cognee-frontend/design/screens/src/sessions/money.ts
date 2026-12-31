import { useFormatter } from "use-intl";

/** In US dollars. What is almost nothing does not read as nothing. */
export function useMoney() {
  const format = useFormatter();
  return (cost: number) => format.number(cost > 0 ? Math.max(cost, 0.0001) : cost, { style: "currency", currency: "USD", maximumFractionDigits: cost === 0 ? 0 : cost < 0.1 ? 4 : 2 });
}
