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

## 3. Multi-Vendor Marketplace Security Invariants & Adversarial Payloads

### Data Invariants
8. **Admin-Only Store Approval & Featured Governance (`stores`, `storeApplications`)**: Applicants can only submit new `stores` and `storeApplications` with `approvalStatus == 'PENDING'`, `isActive == false`, `isFeatured == false`, `featuredActive == false`, and `ownerUid == request.auth.uid`. Only verified Admins can approve, reject, suspend, deactivate, reactivate, or feature a store.
9. **Seller Role Escalation Lock (`users`)**: Customers can NEVER set `role: 'seller'` or `sellerStatus: 'APPROVED'` on `/users/{uid}`. Only verified Admins may assign the `seller` role upon approving a store.
10. **Strict Store Isolation for Products, Categories & Orders (`products`, `categories`, `orders`)**: A seller can ONLY create, update, or delete `products` and `categories` belonging to their own `APPROVED` and `isActive == true` store (`store.ownerUid == request.auth.uid`). A seller can ONLY read and update `orders` where `storeOwnerUid == request.auth.uid` and only through permitted preparation steps (`confirmed`, `preparing`, `ready_for_delivery`, or `cancelled` while unshipped).
11. **Private Seller Notifications & Store Messages (`notifications`, `storeMessages`)**: Sellers can only read their own `notifications` (`recipientUid == request.auth.uid`) and messages for their own store (`storeOwnerUid == request.auth.uid`).
12. **Verified Multi-Vendor Order Creation**: Orders placed for a vendor store MUST verify via `get()` that the target store exists, is `APPROVED`, `isActive == true`, `isOpen == true`, and not `temporaryClosure == true`, and that `items[0]` belongs to that exact `storeId`.

### Marketplace Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
13. **Self-Approval on Create**: Customer A creates `/stores/store_hack` with `approvalStatus: 'APPROVED'`, `isActive: true`, or `isFeatured: true`.
14. **Seller Self-Approval on Update**: Pending store owner attempts `update` on `/stores/store_1` changing `approvalStatus` from `'PENDING'` to `'APPROVED'` or `isFeatured` to `true`.
15. **Self-Role Escalation**: Customer A updates `/users/customer_A` setting `role: 'seller'`.
16. **Cross-Store Product Tampering**: Approved Seller A attempts `update` or `delete` on `/products/prod_B` belonging to Seller B's store.
17. **Unapproved Seller Product Creation**: Pending or Suspended store owner attempts `create` on `/products/prod_1` before Admin approval.
18. **Cross-Store Order Snooping**: Approved Seller A attempts `get` or `list` on `/orders` belonging to Seller B (`storeOwnerUid == seller_B`).
19. **Seller Forging Delivered / COD Collected**: Approved Seller A attempts `update` on their own store order setting `status: 'delivered'` or `paymentStatus: 'collected'`.
20. **Cross-Store Featured Tampering**: Approved Seller A attempts `update` on `/stores/store_A` setting `featuredPriority: 1` or `featuredActive: true`.

## 4. Customer-to-Seller Real-Time Messaging Invariants & Adversarial Payloads

### Data Invariants
13. **Participant-Only Conversation Isolation (`conversations`)**: Only the owning customer (`customerId == request.auth.uid`), the store owner (`storeOwnerUid == request.auth.uid`), or a verified Admin (`isAdmin()`) may read a conversation. New conversations may ONLY be created by verified authenticated customers targeting a store whose `stores/{storeId}` document exists with `approvalStatus == 'APPROVED'` and `isActive == true`, and `storeOwnerUid` MUST match `store.ownerUid`.
14. **Atomic, Immutable Private Messages (`messages`)**: Every message MUST have `senderUid == request.auth.uid`, `createdAt == request.time`, `isRead == false`, `deliveryStatus == 'sent'`, `readAtMs == 0`, and an existing/atomic parent `conversations/{conversationId}` (`existsAfter`). Customers can only message approved, active stores (`senderRole == 'customer'`, `recipientUid == storeOwnerUid`). Sellers can only reply to conversations belonging to their own approved, active store (`senderRole == 'seller'`, `recipientUid == customerId`). Once created, `content`, `senderUid`, `recipientUid`, `storeId`, and `createdAt` are strictly immutable; only the recipient (or Admin) may update delivery/read receipt fields (`deliveryStatus`, `isRead`, `deliveredAtMs`, `readAtMs`).
15. **Participant Membership Records (`messageParticipants`)**: Strictly two participant documents exist per conversation (customer & seller). Only the conversation participants or Admin can read/update their unread counts and read timestamps.
16. **Push Notification Integrity (`notifications`)**: Verified customers can create `customer_message` notifications strictly for an approved store's `ownerUid`. Approved active sellers can create `seller_message` notifications strictly for the `customerId` of a valid conversation belonging to their own store. Recipients can only read/update `isRead` on their own notifications.

### Messaging Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
21. **Cross-Store Seller Snooping (`conversations`)**: Approved Seller A attempts `get` or `list` on Seller B's customer conversations.
22. **Cross-Customer Message Snooping (`messages`)**: Customer A attempts `get` or `list` on messages belonging to Customer B.
23. **Messaging Pending/Suspended Store**: Customer A attempts `create` on `/conversations/conv_pending_custA` for a store whose `approvalStatus != 'APPROVED'` or `isActive != true`.
24. **Sender UID Spoofing**: Customer A attempts `create` on `/messages/msg_spoof` with `senderUid: 'seller_uid'` or `senderRole: 'seller'`.
25. **Message Content Tampering on Read Update**: Recipient attempts `update` on `/messages/msg_1` modifying `content` alongside `isRead: true`.
26. **Self Read-Receipt Forgery**: Sender attempts `update` on their own outbound message setting `deliveryStatus: 'read'` and `isRead: true`.
27. **Unauthorized Seller Notification Spoofing**: Seller A attempts `create` on `/notifications/notif_spoof` with `type: 'seller_message'` targeting a customer who has no conversation with Seller A's store.

## 5. Seller Wallet & Withdrawal Management Invariants & Adversarial Payloads

### Data Invariants
17. **Atomic Balance Governance (`sellerWallets`)**: Sellers can ONLY `get` or `list` their own wallet (`sellerUid == request.auth.uid`) and can NEVER `create`, `update`, or `delete` any wallet document. Verified Admins (`isAdmin()`) have full governance. Active assigned Riders (`isActiveRider()`) may ONLY atomically credit `availableBalance`, `totalEarnings`, and `totalCommissionPaid` (never modifying `pendingBalance`, `totalWithdrawals`, or `walletStatus`) when paired in the same Firestore transaction with a brand-new, deterministic `walletTransactions/earn_${orderId}_${sellerUid}` document (`!exists(earnTx) && existsAfter(earnTx)`) tied to their delivered + COD-collected order (`order.status == 'delivered'`, `order.paymentStatus == 'collected'`, `order.codCollectedBy == request.auth.uid`), bounded strictly by `earnTx.amount <= order.subtotal`. All balances MUST remain non-negative (`>= 0`).
18. **Immutable Financial Ledger (`walletTransactions`)**: Once created by Admin, Cloud Functions, or an active rider's verified COD collection, transaction records cannot be updated or deleted (`allow update, delete: if false`). Sellers can only read their own transactions (`sellerUid == request.auth.uid`). Deterministic transaction IDs (`earn_${orderId}_${sellerUid}`, `comm_${orderId}_${sellerUid}`) guarantee duplicate order credits are impossible at the database layer.
19. **Rider Payment Collection & Reconciliation (`rider_cod_collections`)**: Riders can ONLY create collection records for their own delivered assigned orders with `collectionStatus == 'collected'` and `reconciliationStatus == 'pending_verification'`. Riders can NEVER alter `reconciliationStatus` to `'verified'` or modify existing collection records; Admin verifies physical cash remittance separately without double-crediting already-settled wallets.
20. **Two-Stage Withdrawal Governance (`withdrawalRequests`)**: Approved, active sellers with an active wallet and sufficient `availableBalance` can ONLY create a `pending` withdrawal request for their own UID. Sellers can never update or delete withdrawal requests. Only verified Admins / Cloud Functions can transition statuses: `pending -> processing` (Approve & reserve funds; strictly forbidden from jumping straight to `paid`), `processing -> paid` (requires non-empty `payoutReference` and `paidByAdminUid`), or `pending/processing -> rejected` (requires `rejectionReason` >= 4 chars and refunds reserved funds). Terminal states (`paid`, `rejected`) are permanently locked.
21. **Protected Payout Accounts & KYC (`sellerPayoutAccounts`)**: Readable ONLY by the owning seller or Admin (`list` restricted to Admin). Sellers can register/update their GCash/Bank details and upload KYC documents, but can NEVER set `kycStatus` to `'verified'` or `'rejected'`.
22. **Immutable Admin Audit Trail (`walletAuditLogs`)**: Strictly Admin-only read/create, with `allow update, delete: if false`.

### Wallet Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
28. **Seller Direct Balance Forgery**: Approved Seller A attempts `update` on `/sellerWallets/seller_A` increasing `availableBalance` from `0` to `50000`.
29. **Unauthorized / Duplicate / Inflated Rider Credit Attack**: Active Rider attempts to (a) credit `/sellerWallets/seller_A` without an atomic brand-new `earn_${orderId}_${sellerUid}` transaction for a delivered+collected order assigned to them, (b) credit an amount exceeding `order.subtotal`, (c) replay the same `orderId` for a duplicate credit, or (d) alter `reconciliationStatus` to `'verified'` on `/rider_cod_collections/ord_1`.
30. **Cross-Seller Wallet Snooping**: Seller A attempts `get` or `list` on `/sellerWallets/seller_B` or `/walletTransactions` belonging to Seller B.
31. **Unapproved / Suspended Seller Withdrawal**: Suspended Seller A attempts `create` on `/withdrawalRequests/wdr_1`.
32. **Over-Balance Withdrawal Spoof**: Seller A with `availableBalance: 200` attempts `create` on `/withdrawalRequests/wdr_over` with `requestedAmount: 1000`.
33. **Seller Self-Approving Withdrawal**: Seller A attempts `create` on `/withdrawalRequests/wdr_paid` with `status: 'paid'` or `update` on an existing request.
34. **Skipping Approval Directly to Paid**: Admin attempts `update` on a `pending` withdrawal request setting `status: 'paid'` directly without moving through `processing` first, or setting `status: 'paid'` without a `payoutReference`.
35. **Ledger Tampering / Deletion**: Any user (including Admin via client SDK) attempts `update` or `delete` on `/walletTransactions/tx_1` or `/walletAuditLogs/log_1`.
36. **Self-KYC Verification Spoof**: Seller A attempts `update` on `/sellerPayoutAccounts/seller_A` setting `kycStatus: 'verified'`.

## 6. Admin Commission Management Invariants & Adversarial Payloads

### Data Invariants
23. **Admin-Only Commission Rate Governance (`sellerCommissionSettings`)**: Only verified Admins (`isAdmin()`) may create or update per-seller commission percentages, default/custom overrides, or `commissionEnabled` toggles. Sellers and riders can NEVER modify or delete commission settings (`allow delete: if false`). Sellers can only read their own commission configuration (`sellerUid == request.auth.uid`).
24. **Immutable Commission Ledger (`commissionTransactions`)**: Once recorded, commission deduction (`comm_${orderId}_${sellerUid}`) and reversal (`commrev_${orderId}_${sellerUid}`) entries can NEVER be updated or deleted (`allow update, delete: if false`). Deterministic document IDs guarantee commission can only be deducted once per order and reversed at most once per order.
25. **Atomic Rider Commission Pairing**: Active Riders may ONLY create a `commissionTransactions/comm_${orderId}_${sellerUid}` deduction document atomically alongside `walletTransactions/comm_${orderId}_${sellerUid}` (`existsAfter`) for their own delivered + COD-collected order, strictly bounded by `commissionAmount <= grossFoodSubtotal` (excluding delivery fees).
26. **Order Reversal Governance**: Only verified Admins or Cloud Functions can create `commission_refund` wallet transactions and `commrev_${orderId}_${sellerUid}` reversal entries when an eligible order is cancelled or refunded.

### Commission Management Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
37. **Seller Modifying Own Commission Rate**: Approved Seller A attempts `create` or `update` on `/sellerCommissionSettings/seller_A` setting `commissionEnabled: false` or `customCommissionRatePercent: 0`.
38. **Seller Modifying Default Platform Commission**: Approved Seller A attempts `update` on `/walletSettings/default` setting `commissionRatePercent: 0`.
39. **Duplicate Commission Deduction or Tampering**: Any client attempts `update` or `delete` on `/commissionTransactions/comm_ord1_sellerA`.
40. **Cross-Seller Commission Snooping**: Seller A attempts `get` or `list` on `/sellerCommissionSettings/seller_B` or `/commissionTransactions` belonging to Seller B.
41. **Rider Forging Commission Reversal**: Active Rider attempts `create` on `/commissionTransactions/commrev_ord1_sellerA` with `entryType: 'reversal'`.

## 7. Pre-Launch Mode & Rider Registration Governance

### Data Invariants
27. **Admin-Only Launch Mode Gate (`platformSettings/launch`)**: Readable publicly so all portals synchronize in real time, writable strictly by verified Admins (`isAdmin()`). Missing documents or any mode other than `'official_launch'` fail closed to `'pre_launch'`.
28. **Backend Pre-Launch Transaction Lock**: While `/platformSettings/launch.mode != 'official_launch'`, Firestore Rules, Express routes, and Cloud Functions strictly reject all order creation/updates (`orders`), COD cash collections (`rider_cod_collections`), delivery fee commission settlements (`rider_delivery_fee_transactions`), new receipt creation (`receipts`, `receipt_counters`), wallet transactions (`walletTransactions`), withdrawals (`withdrawalRequests`), cash-ins (`cashInRequests`), commission ledger writes (`commissionTransactions`), and paid featured menu subscriptions/payments (`featuredDishSubscriptions`, `featuredMenuPayments`, `featuredDishes` paid slots), while preserving store/rider registration, admin approval, zero-balance wallet creation, menu curation, KYC, and free featured dish setup.
29. **Rider Self-Registration Isolation (`riderApplications`)**: Signed-in users can only create `PENDING` applications with `applicantUid == request.auth.uid`. Only verified Admins can transition `status` to `APPROVED` or `REJECTED`.

### Pre-Launch & Onboarding Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
42. **Non-Admin Launch Mode Bypass**: Customer, Seller, or Rider attempts `update` on `/platformSettings/launch` setting `mode: 'official_launch'`.
43. **Pre-Launch Order Bypass**: Customer or Seller attempts `create` on `/orders/ord_prelaunch` while `platformSettings/launch` is missing or `'pre_launch'`.
44. **Pre-Launch Financial / Withdrawal Bypass**: Seller attempts `create` on `/withdrawalRequests/wdr_prelaunch` or `/cashInRequests/cin_prelaunch`, or Rider attempts `create` on `/rider_cod_collections/ord_1` during Pre-Launch Mode.
45. **Rider Self-Approving Application**: Applicant attempts `create` or `update` on `/riderApplications/riderapp_1` setting `status: 'APPROVED'`.

## 8. Open Rider Dispatch System Invariants & Adversarial Payloads

### Data Invariants
30. **Strict Pre-Acceptance PII Isolation (`deliveryDispatches`)**: Dispatch documents under `/deliveryDispatches/{orderId}` ONLY store Order #, Store Name, Store Category, Pickup Barangay/Area summary, Delivery Barangay, Distance km, Delivery Fee, Rider Earnings Estimate, Item Count, Status, and Dispatch timestamps. Customer phone numbers, house numbers, street addresses, customer GPS coordinates, and seller private phone numbers are strictly forbidden from `/deliveryDispatches`. Unassigned riders are blocked from reading `/orders/{orderId}` until atomic acceptance assigns `orders.riderId == emailToId(request.auth.token.email)`.
31. **Ready-to-Pickup Gating**: Open dispatch documents (`status in ['available', 'reopened']`) can ONLY reference orders whose status is `'ready_for_delivery'` with empty `riderId == ''`. Confirmed or preparing orders never enter the dispatch queue.
32. **Eligible Rider Enforcement**: Accepting a dispatch requires ALL of: verified email signed-in user, existing `/riders/{riderDocId}` with `isActive == true`, `accountStatus == 'active'`, `isAvailable == true`, `availability == 'online'`, `activeDispatchId == ''`, and Official Launch Mode (`platformSettings/launch.mode == 'official_launch'`).
33. **Atomic Single-Winner Lock (`getAfter` Cross-Document Verification)**: Accepting a dispatch must atomically update `/deliveryDispatches/{orderId}` (`available/reopened -> accepted`), `/orders/{orderId}` (`ready_for_delivery -> rider_assigned`), and `/riders/{riderDocId}` (`activeDispatchId == orderId`) in one Firestore transaction, mathematically preventing two riders from winning the same delivery or one rider from holding multiple simultaneous active deliveries.
34. **Controlled Release Governance**: Assigned riders cannot self-reopen `/deliveryDispatches` or silently clear `riderId` on `/orders`. Riders can only submit `status: 'release_requested'` with a non-empty reason (>= 5 chars), while Admin retains sole authority to reopen to the queue or reassign another eligible rider.

### Open Dispatch Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
46. **Unassigned Rider PII Snooping**: Active Rider A attempts `get` or `list` on `/orders/ord_unassigned` prior to winning the dispatch.
47. **Offline / Inactive Rider Acceptance Bypass**: Offline (`isAvailable: false`) or Inactive (`isActive: false`) Rider attempts atomic acceptance on `/deliveryDispatches/ord_ready` or `/orders/ord_ready`.
48. **Multi-Order Double Acceptance**: Active Online Rider A who already owns `activeDispatchId == 'ord_1'` attempts to accept `'ord_2'` before delivering `'ord_1'`.
49. **Accepting Unready Order**: Active Online Rider A attempts to hijack `/orders/ord_preparing` whose `status == 'preparing'`.
50. **Silent Abandonment / Self-Reopen**: Assigned Rider A attempts to set `deliveryDispatches/ord_1.status = 'reopened'` or clear `orders/ord_1.riderId = ''` directly without Admin authorization.
51. **Overwriting Existing Winner**: Rider B attempts `update` on `/deliveryDispatches/ord_1` when `status == 'accepted'` by Rider A.

