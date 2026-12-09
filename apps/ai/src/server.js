import "dotenv/config";
import express from "express";

const app = express();
const port = Number(process.env.AI_PORT || 4001);

app.use(express.json({ limit: "1mb" }));
app.get("/health", (_request, response) => {
  response.json({ status: "ok", service: "ai" });
});

app.listen(port, () => {
  console.log(`AI service listening on port ${port}`);
});
