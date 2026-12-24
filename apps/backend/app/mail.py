"""Sending email: "forgot password" and "confirm your email". Tests swap the sender for their own."""
import smtplib
from collections.abc import Callable
from email.message import EmailMessage

from .config import get_settings

# (to, subject, text) -> None. Raises when the message could not be handed over.
Mailer = Callable[[str, str, str], None]


def mail_ready() -> bool:
    settings = get_settings()
    return bool(settings.smtp_host and settings.mail_from)


def _send(to: str, subject: str, text: str) -> None:
    settings = get_settings()
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = settings.mail_from, to, subject
    message.set_content(text)
    # Port 465 speaks TLS from the first byte; the others start plain and upgrade.
    secure = settings.smtp_port == 465
    with (smtplib.SMTP_SSL if secure else smtplib.SMTP)(settings.smtp_host, settings.smtp_port, timeout=20) as server:
        if not secure:
            server.starttls()
        if settings.smtp_user:
            server.login(settings.smtp_user, settings.smtp_password)
        server.send_message(message)


def get_mailer() -> Mailer | None:
    """The sender, or None while email is not set up."""
    return _send if mail_ready() else None
