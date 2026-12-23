"""Pydantic v2 domain models and API request schemas."""
from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

PrepStation = Literal["HOT", "COLD", "GRILL", "BAR", "PASS"]
DietaryTag = Literal["VEG", "VEGAN", "GLUTEN_FREE", "SPICY", "CONTAINS_NUTS"]
TableState = Literal["AVAILABLE", "RESERVED", "OCCUPIED", "BILL_REQUESTED", "CLEANING", "OUT_OF_SERVICE"]
OrderItemStatus = Literal["QUEUED", "PREPARING", "READY", "SERVED", "CANCELLED"]
RequestType = Literal["WATER", "CUTLERY", "NAPKINS", "CLEAN_TABLE", "BILL", "ALLERGY_HELP", "STAFF_ASSIST"]
WaitlistStatus = Literal["WAITING", "CALLED", "SEATED", "EXPIRED", "CANCELLED"]
PaymentProvider = Literal["MOCK", "UPI_QR", "CARD_GATEWAY", "CASH"]


class EntryEventInput(BaseModel):
    deviceId: str = Field(default="kiosk_main", min_length=1, max_length=80)
    direction: Literal["IN", "OUT"]
    partySize: int = Field(ge=1, le=20)
    zoneId: str | None = None
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    source: Literal["CAMERA_AI", "IOT_SENSOR", "KIOSK", "MANUAL"] = "KIOSK"
    detectedAt: str | None = None


class CreateWaitlistInput(BaseModel):
    partySize: int = Field(ge=1, le=20)
    guestLabel: str | None = Field(default=None, max_length=60)
    contactChannel: str | None = Field(default=None, max_length=80)


class UpdateWaitlistInput(BaseModel):
    status: WaitlistStatus
    assignedTableId: str | None = None


class QrSessionExchangeInput(BaseModel):
    qrToken: str | None = None
    tableCode: str | None = None
    partySize: int = Field(default=2, ge=1, le=20)


class UpdateTableStateInput(BaseModel):
    state: TableState


class SelectedModifierInput(BaseModel):
    groupId: str
    optionId: str


class OrderItemInput(BaseModel):
    menuItemId: str
    quantity: int = Field(ge=1, le=30)
    selectedModifiers: list[SelectedModifierInput] = Field(default_factory=list)
    specialInstructions: str | None = Field(default=None, max_length=240)


class CreateOrderInput(BaseModel):
    type: Literal["DINE_IN", "TAKEAWAY"] = "DINE_IN"
    tableId: str | None = None
    sessionId: str | None = None
    notes: str | None = Field(default=None, max_length=400)
    items: list[OrderItemInput] = Field(min_length=1)


class UpdateOrderItemStatusInput(BaseModel):
    status: OrderItemStatus


class BumpOrderInput(BaseModel):
    targetStatus: Literal["PREPARING", "READY", "SERVED"] | None = None


class CancelOrderInput(BaseModel):
    reason: str | None = Field(default=None, max_length=240)


class CreateMenuItemInput(BaseModel):
    categoryId: str
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    priceMinor: int = Field(ge=100)
    station: PrepStation
    prepTimeMin: int = Field(default=12, ge=1, le=120)
    dietaryTags: list[DietaryTag] = Field(default_factory=list)
    isAvailable: bool = True
    imageUrl: str | None = None


class UpdateMenuItemInput(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    priceMinor: int | None = Field(default=None, ge=100)
    station: PrepStation | None = None
    prepTimeMin: int | None = Field(default=None, ge=1, le=120)
    isAvailable: bool | None = None
    dietaryTags: list[DietaryTag] | None = None


class CreateServiceRequestInput(BaseModel):
    tableId: str | None = None
    sessionId: str | None = None
    type: RequestType
    note: str | None = Field(default=None, max_length=240)


class ClaimRequestInput(BaseModel):
    staffId: str | None = None
    staffName: str | None = None


class PayBillInput(BaseModel):
    provider: PaymentProvider = "MOCK"
    tipMinor: int = Field(default=0, ge=0)
    amountMinor: int | None = Field(default=None, ge=1)
    splitMode: Literal["NONE", "EQUAL", "BY_ITEM"] = "NONE"


class StaffLoginInput(BaseModel):
    pin: str = Field(min_length=4, max_length=12)
