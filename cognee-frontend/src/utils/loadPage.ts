import { withBasePath } from "@/utils/withBasePath";

/** Loads a page of the app from the server, with nothing kept of what was on screen. */
export default function loadPage(path: string): void {
  window.location.assign(withBasePath(path));
}
