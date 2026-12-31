const home = await fetch("http://127.0.0.1:3000/");
console.log(home.status, (await home.text()).trim());
