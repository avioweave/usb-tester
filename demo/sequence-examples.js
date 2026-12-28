// sequence-examples.js - example packet lists for "Send a sequence" (WebUSB tab, step 5). Loading one only fills the
// box; nothing is sent until you click a send button. Each entry: { id, label, text }.
export const SEQUENCE_EXAMPLES = [
  {
    id: 'knobster-v2',
    label: 'Knobster V2 start-up (from Sim Innovations libknobster facts)',
    text: `# Knobster V2 start-up. Facts read from Sim Innovations' libknobster, whose README says
# "There is no license in place. You can use this software as you please." Not tested on a real knob yet.
# Endpoint 4 OUT, 16-byte packets. Each line = one packet: a count byte, then the frame FF, length, payload.
# The rest of each packet is filled with zeros. Start polling endpoint 3 (length 16) first to see the replies.
#
# Hello, then wait for the reply on IN 3
03 FF 01 01
03 FF 01 16
#
# Repeat sends the lines above once, then loops only the lines below this marker:
# repeat-from-here
# Set-up lines. Repeat re-sends them the way the maker's library does (about one every 100 ms).
07 FF 05 03 01 04 01 02
07 FF 05 03 00 04 01 02
07 FF 05 03 02 04 01 02
07 FF 05 03 03 04 01 02
07 FF 05 03 04 05 01 32
09 FF 07 04 00 01 02 01 00 02
09 FF 07 04 01 01 02 02 03 02
#
# Events then arrive on IN 3 (tick "Decode FF-framed stream" to see them):
#   FF 02 0B <dial 00|01> and FF 02 0C <dial 00|01> for turns (one per direction),
#   FF 02 0D 04 for button press and FF 02 0E 04 for button release.
`,
  },
];
