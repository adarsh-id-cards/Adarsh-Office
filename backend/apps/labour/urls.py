"""URL routes for `/api/v1/labourers/*`."""
from django.urls import path

from .views import (
    LabourerDetailView,
    LabourerJobsView,
    LabourerListCreateView,
    LabourerMaterialDetailView,
    LabourerMaterialsView,
)

app_name = "labour"

urlpatterns = [
    path("", LabourerListCreateView.as_view(), name="labourer-list-create"),
    path("<uuid:labourer_id>/", LabourerDetailView.as_view(), name="labourer-detail"),
    path("<uuid:labourer_id>/jobs/", LabourerJobsView.as_view(), name="labourer-jobs"),
    path(
        "<uuid:labourer_id>/materials/",
        LabourerMaterialsView.as_view(),
        name="labourer-materials",
    ),
    path(
        "<uuid:labourer_id>/materials/<uuid:tx_id>/",
        LabourerMaterialDetailView.as_view(),
        name="labourer-material-detail",
    ),
]
