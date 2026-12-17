from django.urls import path

from .views import (
    AccessoryCatalogListAPIView,
    CardTypeCatalogListAPIView,
    CatalogOptionDetailAPIView,
    CatalogOverviewAPIView,
    LanyardSizeCatalogListAPIView,
)

urlpatterns = [
    path("", CatalogOverviewAPIView.as_view(), name="catalog-overview"),
    path("<uuid:pk>/", CatalogOptionDetailAPIView.as_view(), name="catalog-detail"),
    path("card-types/", CardTypeCatalogListAPIView.as_view(), name="catalog-card-types"),
    path("lanyard-sizes/", LanyardSizeCatalogListAPIView.as_view(), name="catalog-lanyard-sizes"),
    path("accessories/", AccessoryCatalogListAPIView.as_view(), name="catalog-accessories"),
]
