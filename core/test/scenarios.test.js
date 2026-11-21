var test = require('node:test'), assert = require('assert');
var run = require('./scenario');
var sc = require('../vectors/scenarios.json').scenarios;
sc.forEach(function (s) { test('scenario: ' + s.name, function () { return run(s); }); });
