/**
 * models/MeetingMinute.ts — Minutes of Meeting (MOM) Schema
 * Collection: meeting_minutes
 */

import mongoose, { Schema, Model } from 'mongoose';
import type { MeetingMinute } from '@/types';

const PersonSchema = new Schema(
  {
    id:          { type: String, default: '' },
    name:        { type: String, required: true, trim: true },
    email:       { type: String, default: '', lowercase: true, trim: true },
    department:  { type: String },
    designation: { type: String },
    role:        { type: String },
  },
  { _id: false }
);

const ActionItemSchema = new Schema(
  {
    id:                { type: String, required: true },
    description:       { type: String, required: true, trim: true, maxlength: 1000 },
    owner:             { type: PersonSchema },
    ownerCode:         { type: String, trim: true, maxlength: 16 },
    assignedOn:        { type: String },
    dueDate:           { type: String },
    revisedTargetDate: { type: String },
    priority:          { type: String, enum: ['URGENT', 'HIGH', 'NORMAL'], default: 'NORMAL' },
    status:            { type: String, enum: ['Open', 'In Progress', 'Done'], default: 'Open' },
    taskId:            { type: String },
  },
  { _id: false }
);

const MeetingMinuteSchema = new Schema<MeetingMinute>(
  {
    id:                { type: String, required: true, unique: true, index: true },
    momNumber:         { type: String, required: true, unique: true },
    title:             { type: String, required: true, trim: true, maxlength: 300 },
    subtitle:          { type: String, trim: true, maxlength: 300 },
    companyName:       { type: String, trim: true, maxlength: 200 },
    meetingDate:       { type: String, required: true },
    lastReviewedOn:    { type: String },
    startTime:         { type: String },
    endTime:           { type: String },
    meetingType:       { type: String, enum: ['Internal', 'Client', 'Vendor', 'Review', 'Site Visit', 'Other'], default: 'Internal' },
    mode:              { type: String, enum: ['In Person', 'Virtual', 'Phone Call'], default: 'In Person' },
    location:          { type: String, trim: true },
    department:        { type: String },
    chairperson:       { type: PersonSchema },
    attendees:         { type: [PersonSchema], default: [] },
    externalAttendees: { type: String, trim: true },
    agenda:            { type: String, trim: true, maxlength: 5000 },
    discussion:        { type: String, default: '', maxlength: 20000 },
    decisions:         { type: [String], default: [] },
    actionItems:       { type: [ActionItemSchema], default: [] },
    nextMeetingDate:   { type: String },
    nextReviewNote:    { type: String, trim: true, maxlength: 80 },
    preparedBy:        { type: String, trim: true, maxlength: 200 },
    status:            { type: String, enum: ['Draft', 'Submitted', 'Reviewed', 'Needs Revision'], default: 'Draft', index: true },
    ceoRemarks:        { type: String, trim: true, maxlength: 3000 },
    reviewedBy:        { type: String },
    reviewedAt:        { type: String },
    submittedAt:       { type: String },
    createdBy:         { type: PersonSchema, required: true },
    createdAt:         { type: String, required: true },
    updatedAt:         { type: String, required: true },
  },
  { timestamps: false, versionKey: false, collection: 'meeting_minutes' }
);

MeetingMinuteSchema.index({ meetingDate: -1 });
MeetingMinuteSchema.index({ updatedAt: -1 });
MeetingMinuteSchema.index({ 'createdBy.email': 1 });
MeetingMinuteSchema.index({ 'attendees.email': 1 });
MeetingMinuteSchema.index({ 'actionItems.owner.email': 1 });

if (mongoose.models && mongoose.models.MeetingMinute) {
  delete mongoose.models.MeetingMinute;
}

export const MeetingMinuteModel: Model<MeetingMinute> =
  mongoose.model<MeetingMinute>('MeetingMinute', MeetingMinuteSchema);

export default MeetingMinuteModel;
