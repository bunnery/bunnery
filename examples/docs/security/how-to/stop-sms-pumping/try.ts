const url = "http://localhost:3000/send-code";

async function sendCode(phone: string, from: string) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Forwarded-For": from },
    body: JSON.stringify({ phone }),
  });
  await response.body?.cancel();
  return response.status;
}

// Ada asks for a code four times.
const ada: number[] = [];
for (let i = 0; i < 4; i++)
  ada.push(await sendCode("+447700900123", "203.0.113.5"));
console.log(`Ada: ${ada.join(" ")}`);

// A pumper texts twelve numbers in one area, each from
// an address of its own.
const pumped: number[] = [];
for (let i = 10; i < 22; i++) {
  const phone = `+88216000${i}`;
  pumped.push(await sendCode(phone, `198.51.100.${i}`));
}
console.log(`Pumper: ${pumped.join(" ")}`);

// Grace's number is in another area.
const grace = await sendCode("+15550100", "192.0.2.8");
console.log(`Grace: ${grace}`);
