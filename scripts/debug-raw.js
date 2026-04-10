const https = require("https");

const apiKey = "AIzaSyACuXOA7kec-a0XmfNpCkELxF8Z6Y23Pw8";
// আমরা v1 এবং gemini-1.5-flash-latest ট্রাই করবো যা সবচেয়ে স্টেবল
const url = `https://generativelanguage.googleapis.com/v1/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

const payload = JSON.stringify({
  contents: [{ parts: [{ text: "Hi" }] }],
});

const options = {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Content-Length": payload.length,
  },
};

console.log("🚀 Sending raw request to Google...");

const req = https.request(url, options, (res) => {
  let data = "";
  res.on("data", (chunk) => (data += chunk));
  res.on("end", () => {
    console.log(`Status Code: ${res.statusCode}`);
    console.log("Full Response from Google:");
    try {
      console.log(JSON.stringify(JSON.parse(data), null, 2));
    } catch (e) {
      console.log(data);
    }
  });
});

req.on("error", (e) => console.error("Network Error:", e));
req.write(payload);
req.end();
