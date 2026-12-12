const { randomInt } = require('crypto');

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const createReference = () => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const sequence = String(randomInt(0, 10000)).padStart(4, '0');
  return `SIM-${date}-${sequence}`;
};

const simulatePayment = async ({ amount, cardNumber, expiry, cvv, holder } = {}) => {
  await delay(1500);

  const card = typeof cardNumber === 'string' ? cardNumber : '';
  const last4 = /^\d{16}$/.test(card) ? card.slice(-4) : '';
  const reference = createReference();

  if (!/^\d{16}$/.test(card)) {
    return { status: 'DECLINED', reference, last4, message: 'El número de tarjeta debe tener 16 dígitos.' };
  }

  const expiryMatch = typeof expiry === 'string' && expiry.match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
  if (!expiryMatch) {
    return { status: 'DECLINED', reference, last4, message: 'La fecha de vencimiento debe tener el formato MM/AA.' };
  }

  const expiryMonth = Number(expiryMatch[1]);
  const expiryYear = 2000 + Number(expiryMatch[2]);
  const now = new Date();
  const isExpired = expiryYear < now.getFullYear()
    || (expiryYear === now.getFullYear() && expiryMonth < now.getMonth() + 1);
  if (isExpired) {
    return { status: 'DECLINED', reference, last4, message: 'La tarjeta está vencida.' };
  }

  if (typeof cvv !== 'string' || !/^\d{3}$/.test(cvv)) {
    return { status: 'DECLINED', reference, last4, message: 'El CVV debe tener 3 dígitos.' };
  }

  if (typeof holder !== 'string' || !holder.trim()) {
    return { status: 'DECLINED', reference, last4, message: 'Escribe el nombre del titular de la tarjeta.' };
  }

  if (last4 === '4242') {
    return { status: 'APPROVED', reference, last4, message: 'Pago aprobado.' };
  }
  if (last4 === '0002') {
    return { status: 'DECLINED', reference, last4, message: 'Fondos insuficientes.' };
  }
  if (last4 === '0069') {
    return { status: 'DECLINED', reference, last4, message: 'Tarjeta vencida o no válida.' };
  }
  return { status: 'DECLINED', reference, last4, message: 'Tarjeta no reconocida.' };
};

module.exports = { simulatePayment };
