"""URL routes for `/api/v1/labourers/*`."""
from django.urls import path

from .views import (
    LabourAssignmentListView,
    LabourerDetailView,
    LabourerJobsView,
    LabourerListCreateView,
)

app_name = "labour"

urlpatterns = [
    path("", LabourerListCreateView.as_view(), name="labourer-list-create"),
    path("assignments/", LabourAssignmentListView.as_view(), name="labour-assignment-list"),
    path("<uuid:labourer_id>/", LabourerDetailView.as_view(), name="labourer-detail"),
    path("<uuid:labourer_id>/jobs/", LabourerJobsView.as_view(), name="labourer-jobs"),
]
