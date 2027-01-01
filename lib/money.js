'use strict';

const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);
const round = (numerator, denominator) => {
  const num = BigInt(numerator);
  const div = BigInt(denominator);
  return Number((2n * num + div) / (2n * div));
};
const scaled = (amount, basis) => round(BigInt(amount) * BigInt(basis), 10000);

function lineTotals(line) {
  const ht = round(BigInt(line.qty) * BigInt(line.price) * BigInt(10000 - line.discount), 10000000);
  const tax = scaled(ht, line.rate);
  const cost = round(BigInt(line.qty) * BigInt(line.cost), 1000);
  return { ...line, ht, tax, gross: ht + tax, costTotal: cost };
}

function totals(lines) {
  const rates = new Map();
  for (const line of lines) {
    const group = rates.get(line.rate) || { rate: line.rate, ht: 0, tax: 0, gross: 0, costTotal: 0 };
    for (const key of ['ht', 'tax', 'gross', 'costTotal']) group[key] += line[key];
    rates.set(line.rate, group);
  }
  return {
    ht: sum(lines, 'ht'), tax: sum(lines, 'tax'), gross: sum(lines, 'gross'),
    costTotal: sum(lines, 'costTotal'), rates: [...rates.values()].sort((a, b) => a.rate - b.rate)
  };
}

module.exports = { sum, round, scaled, lineTotals, totals };