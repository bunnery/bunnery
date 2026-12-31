// Makes the stand-in list fail from now on.
await fetch("http://localhost:4000/", { method: "POST" });
console.log("The exit list now answers 500");
