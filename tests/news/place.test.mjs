// The news layer's placing and topics (scripts/news_place.mjs), on headlines the earliest-match rule placed wrongly in
// the published news.json of 2026-11-30, and on those it placed rightly, which must stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLocator, topicOf } from '../../scripts/news_place.mjs';

const gaz = JSON.parse(readFileSync(new URL('../../scripts/news-gazetteer.json', import.meta.url), 'utf8'));
const { locate, home } = createLocator(gaz);
const cc = text => locate(text)?.cc ?? null;

test('a name that is also a person or another place needs its country', () => {
    // Published on the Seychelles and on Bermuda.
    assert.notEqual(cc('Jess Wilson sworn in as Victoria’s 51st premier after historic election victory'), 'SC');
    assert.notEqual(cc('Tired Hamilton yearns for F1 season to end'), 'BM');
    assert.notEqual(cc('Can new champion Kimi Antonelli overtake F1 legend Lewis Hamilton?'), 'BM');
    // Published in Venezuela: the race is in Spain.
    assert.notEqual(cc("MotoGP Valencia: vince Raul Fernandez davanti a Márquez, che sfoggia la livrea d'oro"), 'VE');
    // With their country named, they are those places.
    assert.equal(locate('Victoria, Seychelles: fishermen protest new port fees')?.pl, 'Victoria');
    assert.equal(locate('Storm floods Hamilton, Bermuda')?.pl, 'Hamilton');
});

test('a name two countries share is the one meant', () => {
    assert.equal(cc('Thousands march in Santiago against pension reform'), 'CL');
    assert.equal(cc('Floods hit Santiago in the Dominican Republic'), 'DO');
});

test('places it got right stay right', () => {
    assert.equal(locate('Closed Milan shops turned into low-cost homes amid Italy’s housing crisis')?.pl, 'Milan');
    assert.equal(cc('Floods Hit Kherson After Dam Collapse'), 'UA');
    assert.equal(cc('Ukraine Claims Strike on Chemical Plant in Samara Region'), 'UA');
    assert.equal(cc('Gaza: aid convoy reaches Rafah'), 'PS');
    assert.equal(home('IT')?.loc, 'source');
    assert.equal(locate('No place here at all'), null);
});

test('a strike is military unless said to be a labour one', () => {
    assert.equal(topicOf('Iran says UN nuclear watchdog must condemn strikes before inspections, state media'), 'conflict');
    assert.equal(topicOf('UN relief chief ‘outraged’ by killing of two MSF workers in Gaza clinic strike'), 'conflict');
    assert.equal(topicOf('Ukraine Claims Strike on Chemical Plant in Samara Region'), 'conflict');
    assert.equal(topicOf('Rail workers on strike across France over pensions'), 'economy');
    assert.equal(topicOf('Sciopero generale dei trasporti venerdì'), 'economy');
    assert.equal(topicOf('Earthquake shakes central Italy'), 'disaster');
});
