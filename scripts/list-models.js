const https = require("https");
const apiKey = "AIzaSyACuXOA7kec-a0XmfNpCkELxF8Z6Y23Pw8";

function listModels(version) {
  const url = `https://generativelanguage.googleapis.com/${version}/models?key=${apiKey}`;
  console.log(`\n🔍 Checking models for version: ${version}...`);

  https.get(url, (res) => {
    let data = "";
    res.on("data", (d) => (data += d));
    res.on("end", () => {
      console.log(`Status: ${res.statusCode}`);
      try {
        const json = JSON.parse(data);
        if (json.models && json.models.length > 0) {
          console.log(`✅ Available models in ${version}:`);
          json.models.forEach((m) => console.log(`   - ${m.name}`));
        } else {
          console.log(`❌ No models found in ${version} or Error response:`);
          console.log(JSON.stringify(json, null, 2));
        }
      } catch (e) {
        console.log("Could not parse response.");
      }
    });
  });
}

listModels("v1");
listModels("v1beta");
