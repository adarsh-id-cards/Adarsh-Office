"""URL routes for `/api/v1/employees/*`."""
from django.urls import path

from .views import (
    AgentDeviceUpdateDownloadView,
    AgentDownloadExeView,
    AgentHeartbeatView,
    AgentOfflineView,
    EmployeeDetailView,
    EmployeeDeviceCreateView,
    EmployeeDeviceDetailView,
    EmployeeDeviceInstallerBundleView,
    EmployeeDeviceRotateTokenView,
    EmployeeListCreateView,
    EmployeeReportView,
    ProductivityRecalculateView,
    ProductivityRuleDetailView,
    ProductivityRuleListCreateView,
)

app_name = "employees"

urlpatterns = [
    path("", EmployeeListCreateView.as_view(), name="employee-list-create"),
    path("agent/heartbeat/", AgentHeartbeatView.as_view(), name="agent-heartbeat"),
    path("agent/offline/", AgentOfflineView.as_view(), name="agent-offline"),
    path("agent/download/", AgentDownloadExeView.as_view(), name="agent-download"),
    path("agent/download-update/", AgentDeviceUpdateDownloadView.as_view(), name="agent-download-update"),
    path("rules/", ProductivityRuleListCreateView.as_view(), name="rule-list-create"),
    path("rules/recalculate/", ProductivityRecalculateView.as_view(), name="rule-recalculate"),
    path("rules/<uuid:rule_id>/", ProductivityRuleDetailView.as_view(), name="rule-detail"),
    path("devices/<uuid:device_id>/", EmployeeDeviceDetailView.as_view(), name="device-detail"),
    path("devices/<uuid:device_id>/rotate-token/", EmployeeDeviceRotateTokenView.as_view(), name="device-rotate-token"),
    path("devices/<uuid:device_id>/installer-bundle/", EmployeeDeviceInstallerBundleView.as_view(), name="device-installer-bundle"),
    path("<uuid:employee_id>/", EmployeeDetailView.as_view(), name="employee-detail"),
    path("<uuid:employee_id>/report/", EmployeeReportView.as_view(), name="employee-report"),
    path("<uuid:employee_id>/devices/", EmployeeDeviceCreateView.as_view(), name="employee-device-create"),
]
