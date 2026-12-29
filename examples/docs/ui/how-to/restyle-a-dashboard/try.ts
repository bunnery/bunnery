const page = await fetch("http://localhost:3000/admin/jobs/");
const html = await page.text();

// The stylesheets the page links, in order.
const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
  ([, href]) => (href?.startsWith("/public/") ? href : "the dashboard's own"),
);
console.log(`Stylesheets: ${links.join(", then ")}`);

const policy = page.headers.get("content-security-policy") ?? "";
console.log(`Styles allowed from: ${/style-src ([^;]+)/.exec(policy)?.[1]}`);

const css = await fetch("http://localhost:3000/public/brand.css");
console.log(`brand.css: ${css.status}`);
