import mongoose from "mongoose";
import { getEnv } from "./env.js";

let isConnected = false;

export async function connectDatabase(uriOverride) {
  if (isConnected && mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  const { mongodbUri } = getEnv();
  const uri = uriOverride || mongodbUri;

  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 8000,
  });
  isConnected = true;
  return mongoose.connection;
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  isConnected = false;
}
