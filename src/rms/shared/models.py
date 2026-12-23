"""Pydantic v2 domain models and API request schemas."""
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

PrepStation = Literal["HOT", "COLD", "GRILL", "BAR", "PASS"]
DietaryTag = Literal["VEG", "VEGAN", "GLUTEN_FREE", "SPICY", "CONTAINS_NUTS"]
TableState = Literal["AVAILABLE", "RESERVED", "OCCUPIED", "BILL_REQUESTED", "CLEANING", "OUT_OF_SERVICE"]
OrderItemStatus = Literal["QUEUED", "PREPARING", "READY", "SERVED", "CANCELLED"]
RequestType = Literal["WATER", "CUTLERY", "NAPKINS", "CLEAN_TABLE", "BILL", "ALLERGY_HELP", "STAFF_ASSIST"]
WaitlistStatus = Literal["WAITING", "CALLED", "SEATED", "EXPIRED", "CANCELLED"]
ReservationStatus = Literal["CONFIRMED", "SEATED", "CANCELLED", "NO_SHOW"]
PaymentProvider = Literal["MOCK", "UPI_QR", "CARD_GATEWAY", "CASH"]
StaffRole = Literal["MANAGER", "KITCHEN", "RUNNER", "CASHIER"]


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


class CreateReservationInput(BaseModel):
    guestName: str = Field(min_length=1, max_length=80)
    phone: str = Field(default="", max_length=32)
    partySize: int = Field(ge=1, le=20)
    reservedFor: str = Field(min_length=4, max_length=40)
    tableId: str | None = None
    notes: str | None = Field(default=None, max_length=240)


class UpdateReservationInput(BaseModel):
    status: ReservationStatus | None = None
    tableId: str | None = None
    notes: str | None = Field(default=None, max_length=240)
    partySize: int | None = Field(default=None, ge=1, le=20)
    reservedFor: str | None = Field(default=None, max_length=40)


class QrSessionExchangeInput(BaseModel):
    qrToken: str | None = None
    tableCode: str | None = None
    partySize: int = Field(default=2, ge=1, le=20)


class UpdateTableStateInput(BaseModel):
    state: TableState


class CreateTableInput(BaseModel):
    code: str = Field(min_length=1, max_length=16)
    zoneId: str
    capacity: int = Field(ge=1, le=24)


class UpdateTableInput(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=16)
    zoneId: str | None = None
    capacity: int | None = Field(default=None, ge=1, le=24)


class TransferTableInput(BaseModel):
    targetTableId: str


class CreateZoneInput(BaseModel):
    name: str = Field(min_length=1, max_length=60)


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
    guestName: str | None = Field(default=None, max_length=60)
    notes: str | None = Field(default=None, max_length=400)
    idempotencyKey: str | None = Field(default=None, max_length=120)
    items: list[OrderItemInput] = Field(min_length=1)


class UpdateOrderItemStatusInput(BaseModel):
    status: OrderItemStatus


class BumpOrderInput(BaseModel):
    targetStatus: Literal["PREPARING", "READY", "SERVED"] | None = None


class CancelOrderInput(BaseModel):
    reason: str | None = Field(default=None, max_length=240)


class CreateCategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=200)


class UpdateCategoryInput(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    description: str | None = Field(default=None, max_length=200)
    sortOrder: int | None = Field(default=None, ge=0)
    active: bool | None = None


class CreateMenuItemInput(BaseModel):
    categoryId: str
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    priceMinor: int = Field(ge=100)
    costMinor: int | None = Field(default=None, ge=0)
    station: PrepStation
    prepTimeMin: int = Field(default=12, ge=1, le=120)
    dietaryTags: list[DietaryTag] = Field(default_factory=list)
    modifierGroups: list[dict[str, Any]] = Field(default_factory=list)
    isAvailable: bool = True
    stockCount: int | None = Field(default=None, ge=0)
    imageUrl: str | None = None


class UpdateMenuItemInput(BaseModel):
    categoryId: str | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    priceMinor: int | None = Field(default=None, ge=100)
    costMinor: int | None = Field(default=None, ge=0)
    station: PrepStation | None = None
    prepTimeMin: int | None = Field(default=None, ge=1, le=120)
    isAvailable: bool | None = None
    stockCount: int | None = None
    clearStockLimit: bool = False
    dietaryTags: list[DietaryTag] | None = None
    modifierGroups: list[dict[str, Any]] | None = None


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
    splitCount: int = Field(default=1, ge=1, le=20)
    confirmImmediately: bool = False
    referenceNote: str | None = Field(default=None, max_length=120)


class ApplyDiscountInput(BaseModel):
    promoCode: str | None = Field(default=None, max_length=40)
    percent: float | None = Field(default=None, ge=0, le=100)
    amountMinor: int | None = Field(default=None, ge=0)
    reason: str | None = Field(default=None, max_length=160)


class SplitBillInput(BaseModel):
    splitCount: int = Field(ge=1, le=20)


class RefundBillInput(BaseModel):
    reason: str = Field(default="Customer refund", max_length=200)


class StaffLoginInput(BaseModel):
    pin: str = Field(min_length=4, max_length=12)


class CreateStaffInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    role: StaffRole
    pin: str = Field(min_length=4, max_length=12)
    assignedStations: list[PrepStation] = Field(default_factory=list)


class UpdateStaffInput(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    role: StaffRole | None = None
    pin: str | None = Field(default=None, min_length=4, max_length=12)
    assignedStations: list[PrepStation] | None = None
    active: bool | None = None


class UpdateSettingsInput(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    tagline: str | None = Field(default=None, max_length=180)
    address: str | None = Field(default=None, max_length=240)
    phone: str | None = Field(default=None, max_length=40)
    gstin: str | None = Field(default=None, max_length=40)
    taxRateBps: int | None = Field(default=None, ge=0, le=2800)
    serviceChargeBps: int | None = Field(default=None, ge=0, le=2500)
    upiId: str | None = Field(default=None, max_length=100)
    upiMerchantName: str | None = Field(default=None, max_length=100)
    receiptFooter: str | None = Field(default=None, max_length=240)
    serviceOpen: bool | None = None
    takeawayEnabled: bool | None = None
    autoSeatTimeoutSec: int | None = Field(default=None, ge=30, le=3600)
    slaMinutesByRequest: dict[str, float] | None = None
    promoCodes: dict[str, dict[str, Any]] | None = None


class CreateFeedbackInput(BaseModel):
    tableId: str | None = None
    tableCode: str | None = None
    sessionId: str | None = None
    rating: int = Field(ge=1, le=5)
    foodRating: int | None = Field(default=None, ge=1, le=5)
    serviceRating: int | None = Field(default=None, ge=1, le=5)
    comment: str = Field(default="", max_length=500)
