"use client";

import { NewsPage } from "@cognee-ui/screens";
import { newsServer } from "./servers/news";

export default function News() {
  return <NewsPage server={newsServer} />;
}
