#!/bin/zsh
cd -- "${0:A:h}" || exit 1
print 'Starting Meanwhile, on Earth…'
print 'Once the server starts, open http://127.0.0.1:8000 in Chrome.'
print 'Keep this window open. Press Control+C to stop the website.'
python3 server.py
print '\nThe server has stopped. If the address is already in use, another server may be running.'
read '?Press Return to close this window.'
