"""Approval of new accounts by server administrators, and requests to join a team.

On with ``ACCOUNT_APPROVAL=true``. An account is then in one of these states:

- waiting: made by a first login. It can see its state and ask for teams, nothing else.
- rejected: refused, or approved once and blocked since. It can see that, and ask again.
- approved without a team: it can ask for teams and choose one. There is no space of its own.
- approved and in a team: what the team allows (``users/team_access``).

A waiting or rejected account is inactive as well (``is_active``), so whatever checks only that
refuses it, a release from before this one included. ``access.py`` holds the checks,
``accounts.py`` and ``team_requests.py`` the decisions, and every decision writes its row of the
history (``history.py``) in its own transaction.
"""
