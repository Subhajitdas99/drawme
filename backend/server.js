require("dotenv").config();

const express = require("express");
const cors = require("cors");
const aiRoutes = require("./routes/aiRoutes");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use("/api/ai", aiRoutes);

app.listen(PORT, () => {
  console.log(`Drawme AI backend listening on http://localhost:${PORT}`);
});
