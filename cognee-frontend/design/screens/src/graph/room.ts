import { useLayoutEffect, useState, type RefObject } from "react";

/** How much room a picture has, as long as it is shown. The start is used until it is measured. */
export function useRoom(frame: RefObject<HTMLElement | null>, start: { wide: number; high: number }) {
  const [room, setRoom] = useState(start);
  useLayoutEffect(() => {
    const box = frame.current!;
    const measure = () => { if (box.clientWidth) setRoom({ wide: box.clientWidth, high: box.clientHeight }); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [frame]);
  return room;
}
