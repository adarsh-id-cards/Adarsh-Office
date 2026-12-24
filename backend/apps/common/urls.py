from django.urls import path

from .views import HealthCheckAPIView, ProMailIntegrationAPIView

urlpatterns = [
    path("health/", HealthCheckAPIView.as_view(), name="health-check"),
    path("integrations/pro-mail/", ProMailIntegrationAPIView.as_view(), name="pro-mail-integration"),
]
