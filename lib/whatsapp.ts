// Opens WhatsApp on the user's own phone with the message ready to send.
// Free for the business: no WhatsApp provider involved.
export function whatsappLink(phone: string, message: string): string | null {
  const digits = phone.replace(/\D/g, "");
  const intl = /^0\d{10}$/.test(digits) ? `234${digits.slice(1)}` : digits;
  return intl.length >= 8 ? `https://wa.me/${intl}?text=${encodeURIComponent(message)}` : null;
}
