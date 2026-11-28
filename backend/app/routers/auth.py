from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import create_access_token, hash_password, verify_password
from app.config import get_settings
from app.database import get_db
from app.dependencies import get_access_token_payload, get_current_user
from app.models import AuditLog, RevokedToken, Role, User
from app.schemas import LoginRequest, RegisterRequest, TokenResponse, UserResponse


router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])


def normalize_email(email: str) -> str:
    return email.strip().lower()


async def audit(
    db: AsyncSession,
    action: str,
    user_id: int | None,
    resource: str | None = None,
    metadata: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            user_id=user_id,
            action=action,
            resource=resource,
            audit_metadata=metadata,
        )
    )
    await db.commit()


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)) -> UserResponse:
    email = normalize_email(payload.email)
    if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Valid email required",
        )

    existing = await db.execute(select(User).where(User.email == email))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    role_result = await db.execute(select(Role).where(Role.name == "viewer"))
    role = role_result.scalar_one_or_none()
    if role is None:
        role = Role(name="viewer")
        db.add(role)
        await db.flush()

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.flush()
    await audit(db, "auth.register", user.id, "user")
    await db.refresh(user, attribute_names=["role"])
    return UserResponse(id=user.id, email=user.email, role=role.name, is_active=user.is_active)


@router.post("/login")
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> TokenResponse:
    email = normalize_email(payload.email)
    result = await db.execute(
        select(User)
        .where(User.email == email)
        .options(selectinload(User.role))
    )
    user = result.scalar_one_or_none()
    if user is None or not verify_password(payload.password, user.password_hash):
        await audit(db, "auth.login_failed", None, "auth", {"email": email})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="User is inactive")

    await audit(db, "auth.login", user.id, "auth")
    token = create_access_token(user.id, user.role.name)
    settings = get_settings()
    return TokenResponse(
        access_token=token,
        expires_in_seconds=settings.access_token_minutes * 60,
    )


@router.post("/logout")
async def logout(
    user: User = Depends(get_current_user),
    payload: dict = Depends(get_access_token_payload),
    db: AsyncSession = Depends(get_db),
) -> dict:
    now = int(datetime.now(UTC).timestamp())
    db.add(
        RevokedToken(
            jti=str(payload["jti"]),
            expires_at_epoch=int(payload["exp"]),
        )
    )
    db.add(AuditLog(user_id=user.id, action="auth.logout", resource="auth"))
    await db.execute(delete(RevokedToken).where(RevokedToken.expires_at_epoch <= now))
    await db.commit()
    return {"status": "logged_out"}


@router.get("/me")
async def me(user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse(
        id=user.id,
        email=user.email,
        role=user.role.name,
        is_active=user.is_active,
    )
