import { Meteor } from 'meteor/meteor';
import assert from 'assert';
import { splitIntoChunks } from '../vectorStore';

// A lone surrogate makes JSON.stringify emit "\ud83d" and Qdrant rejects the whole upsert body.
const hasLoneSurrogate = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

if (Meteor.isServer) {
  describe('splitIntoChunks', function () {
    it('never cuts an emoji in two when splitting a long paragraph', function () {
      for (let shift = 0; shift < 4; shift += 1) {
        const text = 'a'.repeat(shift) + '🙂'.repeat(3000);
        const chunks = splitIntoChunks(text);
        assert.ok(chunks.length > 1);
        chunks.forEach((c) => assert.ok(!hasLoneSurrogate(c), `lone surrogate (shift ${shift})`));
      }
    });
    it('never cuts an emoji in two in the paragraph overlap tail', function () {
      const para = ('x' + '🙂').repeat(300);
      const text = Array.from({ length: 20 }, () => para).join('\n\n');
      splitIntoChunks(text).forEach((c) => assert.ok(!hasLoneSurrogate(c)));
    });
  });
}
