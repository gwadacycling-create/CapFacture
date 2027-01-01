'use strict';

const keyForReference = value => String(value || '').normalize('NFKC').trim().toUpperCase();
const generatedReference = id => 'ART-' + id.replace(/[^a-z0-9]/gi,'').slice(0,32).toUpperCase();

module.exports = { keyForReference, generatedReference };