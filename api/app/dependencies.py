from datetime import UTC, datetime
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt.exceptions import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import decode_access_token
from app.database import get_db
from app.models import RevokedToken, Role, User


bearer = HTTPBearer(auto_error=False)


async def get_public_user(db: AsyncSession = Depends(get_db)) -> User:
    result = await db.execute(
        select(User)
        .where(User.email == "public@axen.local")
        .options(selectinload(User.role))
    )
    user = result.scalar_one_or_none()
    if user is not None:
        return user

    role_result = await db.execute(select(Role).where(Role.name == "viewer"))
    role = role_result.scalar_one_or_none()
    if role is None:
        role = Role(name="viewer")
        db.add(role)
        await db.flush()

    user = User(
        email="public@axen.local",
        password_hash="not-used-public-account",
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    await db.refresh(user, attribute_names=["role"])
    return user


async def get_access_token_payload(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict[str, Any]:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    try:
        payload = decode_access_token(credentials.credentials)
    except InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        ) from exc
    return payload


async def get_current_user(
    payload: dict[str, Any] = Depends(get_access_token_payload),
    db: AsyncSession = Depends(get_db),
) -> User:
    revoked = await db.get(RevokedToken, str(payload["jti"]))
    if revoked is not None and revoked.expires_at_epoch > int(datetime.now(UTC).timestamp()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Access token has been revoked",
        )

    result = await db.execute(
        select(User)
        .where(User.id == int(payload["sub"]))
        .options(selectinload(User.role))
    )
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User unavailable",
        )
    return user
