## How to make a release

### Dev release

#### Prepare release
1. Set the project version that will be released in [pyproject.toml](https://github.com/topoteretes/cognee/blob/dev/pyproject.toml#L4)
2. Update `uv.lock` with `uv lock` lock command
3. Create a PR with the changes mentioned above to `dev` and merge it.

#### Perform Release
1. Go to [Release action](https://github.com/topoteretes/cognee/actions/workflows/release.yml)
2. Select `dev` branch and run the workflow.
3. Watch the logs and make sure that everything goes well

### Main release

#### Prepare release
1. Set the project version that will be released in [pyproject.toml](https://github.com/topoteretes/cognee/blob/dev/pyproject.toml#L4)
2. Update `uv.lock` with `uv lock` lock command
3. Create a PR with the changes mentioned above to `main` and merge it.

#### Perform Release
1. Go to [Release action](https://github.com/topoteretes/cognee/actions/workflows/release.yml)
2. Select `main` branch and run the workflow.
3. Watch the logs and make sure that everything goes well

### Release validation

1. Make sure that the correct image is published to [Docker Hub](https://hub.docker.com/r/cognee/cognee)
2. Python package is published to [PyPi](https://pypi.org/project/cognee/)
3. Find the created github release in [GitHub releases](https://github.com/topoteretes/cognee/releases). Edit/prettify the release notes if required.

## Release of this fork

The fork tags its own releases `v<upstream version>-fork.<n>`. The tag builds the images ([fork-ghcr-images.yml](../workflows/fork-ghcr-images.yml)) and is the version the server says it is, on `/health` and in the news of the web UI: the workflow passes it to the Dockerfile as `COGNEE_RELEASE`. An image built any other way calls itself `<version in pyproject.toml>-local`.

1. Before the tag, add an entry at the top of [`cognee/modules/news/releases.json`](../../cognee/modules/news/releases.json) and merge it to `main`. It has to be in the commit that is tagged, because the file ships in the image.
   - `version` is the tag without its `v`, `on` the day of the tag (`YYYY-MM-DD`).
   - `added` and `fixed` are lists of `{"ko": ..., "en": ...}`, both languages for each text.
   - Write for the people who use the server: one or two short sentences on what they can do now, or what works again. No issue numbers, settings by name, routes or other internals. Korean in the polite form (합니다).
   - `cognee/tests/unit/modules/news/test_news.py` checks the form of the file and its order, newest first. It cannot know the next tag, so a forgotten entry is noticed by nobody but you.
2. Tag the commit on `main` and push the tag.
3. Write the notes of the GitHub release. They are for those who run a server, with settings, migrations and issue numbers.
