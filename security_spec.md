# BUHKARI HOUSE Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Private Customer Conversations (`CONVERSATIONS`)**: Each conversation document is keyed by `conversationId == customerId`. A customer can only read, create, or update their own conversation and can never view or enumerate another customer's conversation.
2. **Atomic Message Integrity (`CUSTOMER_MESSAGES`)**: Every message creation MUST be atomically paired with an existing/created parent `CONVERSATIONS/{conversationId}` document (`existsAfter`). Customers can only create messages with `senderRole == 'customer'`, `customerId == request.auth.uid`, and `adminId == ''`. Only verified admins can create messages with `senderRole == 'admin'`.
3. **Immutable Message Content & Strict Read Receipts**: Once created, `messageText`, `senderRole`, `timestamp`, and ownership keys are immutable. Only an admin may mark a customer's message `readStatus = 'read'`, and only the owning customer may mark an admin's message `readStatus = 'read'`.
4. **Personal Notification Inbox Isolation (`NOTIFICATIONS`)**: Customers can only read, mark as read (`isRead`), or delete notifications where `customerId == request.auth.uid`. Promotional and message notifications can only be created by verified admins. Deterministic `notificationId` values prevent duplicate alerts.
5. **Admin-Only Promotions (`PROMOTIONS`)**: Only verified admins can create, update, activate/deactivate, or delete promotions. Customers can only read active (`isActive == true`) promotions. `targetCustomerIds` is strictly bounded (`size() <= 100`) and type-guarded.
6. **Customer Notification Preferences (`CUSTOMER_NOTIFICATION_SETTINGS`)**: Customers can only read and update their own settings document (`customerId == request.auth.uid`). Admins may read settings to honor promotional opt-outs.
7. **Existing Ordering & Delivery Invariants**: All existing `users`, `addresses`, `menuItems`, `deliveryAreas`, `riders`, `orders`, and `admins` invariants remain strictly enforced.

## 2. The "Dirty Dozen" Payloads (Must All Return `PERMISSION_DENIED`)

1. **Cross-Customer Conversation Read**: Customer A attempts `get` or `list` on `CONVERSATIONS/customer_B`.
2. **Cross-Customer Message Snooping**: Customer A attempts `list` on `CUSTOMER_MESSAGES` without `where('customerId', '==', 'customer_A')`.
3. **Admin Sender Role Spoofing**: Customer A attempts `create` on `CUSTOMER_MESSAGES/msg_1` with `senderRole: 'admin'`.
4. **Orphaned Message Write**: Customer A attempts `create` on `CUSTOMER_MESSAGES/msg_2` when `CONVERSATIONS/customer_A` does not exist in the batch (`existsAfter` check).
5. **Message Text Tampering**: Customer A attempts `update` on `CUSTOMER_MESSAGES/msg_1` modifying `messageText` alongside `readStatus`.
6. **Self Read-Receipt Spoofing**: Customer A attempts `update` on their own `senderRole: 'customer'` message setting `readStatus: 'read'`.
7. **Customer Creating Promotional Notification**: Customer A attempts `create` on `NOTIFICATIONS/promo_fake` with `notificationType: 'promotion'`.
8. **Cross-Customer Notification Deletion**: Customer A attempts `delete` on `NOTIFICATIONS/notif_B` owned by Customer B.
9. **Unauthorized Promotion Creation**: Customer A attempts `create` on `PROMOTIONS/promo_fake` with `isActive: true`.
10. **Shadow Field Injection on Settings**: Customer A attempts `create` on `CUSTOMER_NOTIFICATION_SETTINGS/customer_A` including ghost field `isAdmin: true`.
11. **Unverified Email Admin Spoof**: Caller with `email: 'pajareschristopher@gmail.com'` and `email_verified: false` attempts `list` on `CONVERSATIONS`.
12. **Array Overflow / Value Poisoning on Promotion**: Admin attempts `create` on `PROMOTIONS/promo_big` with `targetCustomerIds.size() > 100` or invalid `targetAudience`.
