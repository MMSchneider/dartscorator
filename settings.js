async function loadSelectedPlayers(url = "./php/selected_players.php") {
  try {
    const response = await fetch(url);
    const text = await response.text();
    if (text.trim().startsWith("<")) {
      // likely an HTML error page
      console.error("Error response received:", text);
      return;
    }
    const data = JSON.parse(text);
    // ...existing code to process data...
  } catch (err) {
    console.error("Error in loadSelectedPlayers:", err);
  }
}
// ...existing code...
