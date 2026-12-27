"""Backups of the whole server, started by a server administrator.

One backup is two things below ``get_backup_root()``:

* ``databases/<backup id>.zip``: the relational database, and the files of the server that are
  no documents (``database.py``). It holds password hashes and tokens, so it is in no git
  repository and only the user the server runs as can read it.
* a commit in ``repository``: the documents as the files they are, and the graph of every
  dataset as sorted JSON Lines (``contents.py``). It can also go to a remote (``remote.py``).

``run.py`` makes one. ``python -m cognee.modules.backup.restore`` puts one back.
"""
