from fastapi.security import OAuth2PasswordRequestForm
from fastapi_users.exceptions import UserNotExists

from cognee.infrastructure.databases.relational import get_relational_engine

from ...approval.access import may_sign_in
from ...approval.sign_ins import record_refused_sign_in
from ...get_user_db import get_user_db_context
from ...get_user_manager import get_user_manager_context
from ...methods.create_user import NO_PASSWORD_SENTINEL


async def authenticate_user(email: str, password: str):
    try:
        relational_engine = get_relational_engine()

        async with (
            relational_engine.get_async_session() as session,
            get_user_db_context(session) as user_db,
            get_user_manager_context(user_db) as user_manager,
        ):
            credentials = OAuth2PasswordRequestForm(username=email, password=password)
            user = await user_manager.authenticate(credentials)
            if user is None or not may_sign_in(user):
                # Nobody else hears that there is such an account.
                known = user or await user_db.get_by_email(email)
                if known is not None and known.hashed_password != NO_PASSWORD_SENTINEL:
                    record_refused_sign_in(known, "password")
                return None
            return user
    except UserNotExists:
        print(f"User {email} doesn't exist")
        raise
