/**
 * models/InventoryItem.ts — Internal Inventory / Company Asset Register
 * Collection: inventory_items
 */

import mongoose, { Schema, Model } from 'mongoose';
import type { InventoryItem } from '@/types';

const PersonSchema = new Schema(
  {
    id:          { type: String, default: '' },
    name:        { type: String, required: true, trim: true },
    email:       { type: String, default: '', lowercase: true, trim: true },
    department:  { type: String },
    designation: { type: String },
  },
  { _id: false }
);

const HistorySchema = new Schema(
  {
    at:      { type: String, required: true },
    by:      { type: String, required: true },
    action:  { type: String, required: true },
    details: { type: String },
  },
  { _id: false }
);

const InventoryItemSchema = new Schema<InventoryItem>(
  {
    id:             { type: String, required: true, unique: true, index: true },
    assetTag:       { type: String, required: true, unique: true, trim: true },
    qrToken:        { type: String, unique: true, sparse: true, index: true, trim: true },
    name:           { type: String, required: true, trim: true, maxlength: 200 },
    category:       {
      type: String,
      required: true,
      enum: ['IT & Electronics', 'Furniture', 'Office Equipment', 'Vehicles', 'Tools & Machinery', 'Stationery & Consumables', 'Software & Licenses', 'Other'],
    },
    brand:          { type: String, trim: true },
    model:          { type: String, trim: true },
    serialNumber:   { type: String, trim: true },
    quantity:       { type: Number, default: 1, min: 0 },
    unit:           { type: String, default: 'pcs', trim: true },
    location:       { type: String, trim: true },
    department:     { type: String },
    condition:      { type: String, enum: ['New', 'Good', 'Fair', 'Needs Repair', 'Damaged'], default: 'Good' },
    status:         { type: String, enum: ['Available', 'Assigned', 'Under Maintenance', 'Retired', 'Lost'], default: 'Available', index: true },
    assignedTo:     { type: PersonSchema },
    assignedDate:   { type: String },
    purchaseDate:   { type: String },
    purchaseCost:   { type: Number, min: 0 },
    vendor:         { type: String, trim: true },
    invoiceNumber:  { type: String, trim: true },
    warrantyExpiry: { type: String },
    notes:          { type: String, trim: true, maxlength: 3000 },
    history:        { type: [HistorySchema], default: [] },
    createdBy:      {
      id:    { type: String, default: '' },
      name:  { type: String, required: true },
      email: { type: String, default: '' },
    },
    createdAt:      { type: String, required: true },
    updatedAt:      { type: String, required: true },
  },
  { timestamps: false, versionKey: false, collection: 'inventory_items' }
);

InventoryItemSchema.index({ category: 1, status: 1 });
InventoryItemSchema.index({ 'assignedTo.email': 1 });
InventoryItemSchema.index({ updatedAt: -1 });

if (mongoose.models && mongoose.models.InventoryItem) {
  delete mongoose.models.InventoryItem;
}

export const InventoryItemModel: Model<InventoryItem> =
  mongoose.model<InventoryItem>('InventoryItem', InventoryItemSchema);

export default InventoryItemModel;
