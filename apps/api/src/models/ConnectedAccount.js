import mongoose from "mongoose";

const connectedAccountSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ["github", "google", "local"],
      required: true,
    },
    providerAccountId: { type: String, required: true },
    email: { type: String, default: "" },
    username: { type: String, default: "" },
    displayName: { type: String, default: "" },
    avatarUrl: { type: String, default: "" },
    encryptedAccessToken: { type: String, default: null, select: false },
    encryptedRefreshToken: { type: String, default: null, select: false },
    scopes: [{ type: String }],
    tokenExpiresAt: { type: Date, default: null },
    linkedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

connectedAccountSchema.index(
  { provider: 1, providerAccountId: 1 },
  { unique: true },
);

export const ConnectedAccount =
  mongoose.models.ConnectedAccount ||
  mongoose.model("ConnectedAccount", connectedAccountSchema);
