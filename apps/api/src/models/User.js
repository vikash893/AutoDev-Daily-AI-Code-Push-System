import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  encryptedGithubToken: { type: String, select: false },
  encryptedAiApiKey: { type: String, select: false },
  githubLogin: { type: String, default: "" },
  role: { type: String, enum: ["user", "admin"], default: "user", required: true },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, value) {
      delete value.passwordHash;
      delete value.encryptedGithubToken;
      delete value.encryptedAiApiKey;
      return value;
    },
  },
});

export const User = mongoose.models.User || mongoose.model("User", userSchema);
