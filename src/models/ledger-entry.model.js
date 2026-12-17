const { Schema, model, Types } = require('mongoose');

/** Money owed to a store. Finance pays stores out from these entries. */
const ledgerEntrySchema = new Schema(
  {
    vendorId: { type: Types.ObjectId, ref: 'User', required: true },
    orderId: { type: Types.ObjectId, ref: 'Order', required: true },
    type: { type: String, enum: ['credit', 'debit'], required: true },
    amount: { type: Number, required: true },
    note: { type: String },
  },
  { timestamps: true },
);

module.exports = model('LedgerEntry', ledgerEntrySchema);
