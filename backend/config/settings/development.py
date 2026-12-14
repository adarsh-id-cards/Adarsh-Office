"""Development settings for Pro Office."""
from .base import *  # noqa: F401, F403
from .base import env_bool

DEBUG = env_bool("DJANGO_DEBUG", True)

# NOTE (TEST-MODE AUTH BYPASS):
# Temporarily allow any username/password on POST /api/v1/auth/login/ for local testing.
# To restore real username + password verification, set AUTH_TEST_BYPASS = False (or remove this line).
AUTH_TEST_BYPASS = env_bool("AUTH_TEST_BYPASS", True)

# Allow BrowsableAPIRenderer in development when requested in browser
REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"] = [  # noqa: F405
    "rest_framework.renderers.JSONRenderer",
    "rest_framework.renderers.BrowsableAPIRenderer",
]
