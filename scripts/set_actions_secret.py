"""Sets a GitHub Actions repository secret from a file through the REST API. Neither the value nor the token is ever
printed or written: the token is typed at a hidden prompt (or given in GITHUB_TOKEN), and the value is sealed with the
repository's own public key (a libsodium sealed box), as GitHub requires, before it leaves this computer.

Usage (in your own terminal):
  python scripts/set_actions_secret.py --repo zonkeynet/Q-Radio-Geo --name NEWS_SIGNING_KEY --file %USERPROFILE%\\.qp1ng-keys\\news-1.json

The token: a fine-grained one for this repository only, with "Secrets: Read and write" and nothing else, created on
github.com (Settings -> Developer settings -> Fine-grained tokens). Delete it once the secret is set.
"""
import argparse
import base64
import getpass
import json
import os
import sys
import urllib.error
import urllib.request

from nacl import encoding, public

API = 'https://api.github.com'
MAX_SECRET_BYTES = 48 * 1024  # GitHub's limit for one secret


def call(method: str, url: str, token: str, body=None):
    request = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode('utf-8'), headers={
        'Authorization': f'Bearer {token}',
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'qp1ng-actions-secret',
        'Content-Type': 'application/json',
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        data = response.read()
        return response.status, json.loads(data) if data else None


def seal(value: bytes, public_key_b64: str) -> str:
    """[value] sealed for the repository's public key: only GitHub can open it."""
    box = public.SealedBox(public.PublicKey(public_key_b64.encode('utf-8'), encoding.Base64Encoder()))
    return base64.b64encode(box.encrypt(value)).decode('ascii')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--repo', required=True, help='owner/name')
    parser.add_argument('--name', required=True, help='the secret\'s name, e.g. NEWS_SIGNING_KEY')
    parser.add_argument('--file', required=True, help='the file whose whole content becomes the secret')
    args = parser.parse_args()

    value = open(os.path.expandvars(os.path.expanduser(args.file)), 'rb').read()
    if not value.strip():
        print('the file is empty: nothing set', file=sys.stderr)
        return 1
    if len(value) > MAX_SECRET_BYTES:
        print(f'the file is over {MAX_SECRET_BYTES} bytes: GitHub refuses such a secret', file=sys.stderr)
        return 1

    token = os.environ.get('GITHUB_TOKEN') or getpass.getpass('GitHub token (not shown): ')
    if not token.strip():
        print('no token given: nothing set', file=sys.stderr)
        return 1
    try:
        _, key = call('GET', f'{API}/repos/{args.repo}/actions/secrets/public-key', token.strip())
        status, _ = call('PUT', f'{API}/repos/{args.repo}/actions/secrets/{args.name}', token.strip(),
                         {'encrypted_value': seal(value, key['key']), 'key_id': key['key_id']})
    except urllib.error.HTTPError as e:
        # GitHub's own message only: never the token.
        message = json.loads(e.read() or b'{}').get('message', '')
        print(f'GitHub answered HTTP {e.code}: {message}', file=sys.stderr)
        return 1
    print(f'{args.name} {"created" if status == 201 else "updated"} in {args.repo} ({len(value)} bytes, sealed)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
