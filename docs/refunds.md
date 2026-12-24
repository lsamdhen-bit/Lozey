# Failed songs and manual refunds

## Finance checklist

1. Open **Team → Orders → Paid failures to resolve**. Find the original code. An approval in Telegram and one on the site refer to the same order. Never request another payment. Check whether the audio was eventually delivered.
2. Open **Payment screenshot** privately and match the incoming amount, reference and original payer against the bank statement. Look for a previous return. If something does not match, hold the case for investigation with the customer. A screenshot alone cannot establish a deposit. **Not paid** rejects unconfirmed proof and never transfers money.
3. Check the refund window. Buyers can ask for a refund for 7 days, counted from when they paid (when the order with the payment screenshot came in). This applies to orders paid from 24 December 2026. The order shows the last date. If the window has closed, a refund can still be started only when the buyer asked in time, and the app asks Finance to confirm that. The window doesn't change the reasons for a refund.
4. Contact the buyer. Offer a full return if the song cannot be made. At 24 hours without delivery, offer a full refund or a free remake at an agreed time if the buyer prefers. **24-hour review due** counts from the original order submission because the app does not receive settlement timestamps. Check the bank time and current delivery status. Escalate an active generation job before settling.
5. For a remake, confirm the buyer’s choice and agreed time, then use **Free remake with buyer agreement** on the original order. The same order and approval stay in place. The team member and consent confirmation time are recorded.
6. For a bank return, select **Start refund** and confirm the deposit and prior-return check. Choose **Assign refund to me**. Wait for **Refund pending** under your own name. Only the assigned Finance login can finish. If someone else is assigned, contact that person privately. Do not send another transfer.
7. Recheck the outgoing statement. Manually return the amount actually paid to the original account in mBoB with the order code in remarks. The target is three working days after the decision. The reminder counts weekdays in Bhutan, so verify holidays separately.
8. Only after the transfer succeeds, open **Record a completed transfer**. Enter the outgoing bank reference and transfer date, verify the amount and original payer, then select **Mark refunded**. Confirm **Refunded** in the order history and let the buyer know privately. The app never sends money or verifies the bank statement.
9. If a transfer is uncertain, the assigned checker is unavailable, or the app reports a conflict, refresh the order and reconcile the bank record with Finance before proceeding. Never repeat a transfer to fix a recording error. Keep all references and exported files private.

## Messages to buyers

- The buyer's order page shows "Got your payment, your song unlocks within a few hours." as soon as the screenshot is in, and "Your song is ready," with the link once the song is made after approval.
- If the buyer left a WhatsApp number, Orders shows a button for each message. It opens WhatsApp with the words typed, and the teammate presses send there. Nothing is sent on WhatsApp automatically. Lozey records who opened each message, not whether it was sent.

## Membership and totals

- A failed order paid partly with credit returns the actual cash amount separately from the member credit. The credit is restored once, on completion. For a credit-only or free-song failure, use **Return benefit** instead of a bank return.
- **Gross approved** includes approved failures. **Net approved** subtracts completed cash refunds only. Pending amounts remain visible separately. This is a payments report, not a bank balance or profit statement.
- Use **Overview → Download orders (CSV)** to reconcile against mBoB. Only configured Finance identities receive outgoing references. The monthly percentage counts refunded orders among paid orders submitted that month in Bhutan. Review payment checks and generation if the rate exceeds 5%. Revisit prior months for later returns.

## Other cases for manual review

This workflow covers failed generation. Keep exceptions outside this queue and do not change a delivered order to failed to use it. The following proposals require policy review before use.

| Case | Proposed handling |
| --- | --- |
| Incorrect name, occasion, language or broken delivered audio | One free correction, then a full return if still wrong |
| Duplicate or excess payment | Verify both transactions and return only the duplicate or excess within three working days |
| Harmful song | Remove access and refund in full |
| Change of mind after delivery | Review separately. A discounted remake is a proposal only |
| Suspected false receipt | Verify privately. Do not deliver or send money against unsupported evidence |

## Release checks

Run `node tests/lozey-refunds.mjs` and `node tests/lozey-cost.mjs` from the root with Node 24. Use isolated data to rehearse with two Finance identities, including an interrupted confirmation. Review checkout wording, the 24-hour trigger, the working-day target and exception handling before release. No real payments are needed.
