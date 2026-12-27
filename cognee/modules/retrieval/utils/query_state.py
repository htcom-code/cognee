from cognee.modules.graph.cognee_graph.CogneeGraphElements import Edge


class QueryState:
    """Tracks per-query state across retrieval rounds."""

    def __init__(self, triplets: list[Edge] | None = None, context_text: str = ""):
        self.triplets = triplets or []
        # The leading ones that context_text is made of: all, unless the model takes less.
        self.context_triplets = self.triplets
        self.context_text = context_text
        self.completion = None
        self.done = False

    def merge_triplets(self, new_triplets: list[Edge]):
        """Merge new triplets with existing ones, deduplicating by identity."""
        seen_ids = {id(t) for t in self.triplets}
        for t in new_triplets:
            if id(t) not in seen_ids:
                self.triplets.append(t)
                seen_ids.add(id(t))

    def check_convergence(self, prev_size: int):
        """Mark done if no new triplets were added."""
        if len(self.triplets) == prev_size:
            self.done = True
