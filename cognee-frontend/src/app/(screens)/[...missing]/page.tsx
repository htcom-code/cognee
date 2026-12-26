import { notFound } from "next/navigation";

/** Every address without a page of its own. Next shows its own bare page for those otherwise. */
export default function Missing(): never {
  notFound();
}
