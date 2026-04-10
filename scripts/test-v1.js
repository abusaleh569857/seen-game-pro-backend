const fetch = require('node-fetch');
require('dotenv').config();

async function testV1() {
  const url = `https://generativelanguage.googleapis.com/v1/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`;
  
  const body = {
    contents: [{ parts: [{ text: "Say hello" }] }]
  };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    
    const data = await response.json();
    if (response.ok) {
      console.log("Success with V1 API:", data.candidates[0].content.parts[0].text);
    } else {
      console.log("Error with V1 API:", response.status, data.error ? data.error.message : data);
    }
  } catch (err) {
    console.error("Fetch error:", err.message);
  }
}

testV1();
