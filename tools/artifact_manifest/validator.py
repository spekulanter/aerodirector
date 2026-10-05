"""Validate a proposed FFmpeg manifest as data, without touching its artifacts."""
from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import json
import re
import sys
from typing import Any

SCHEMA_VERSION = 1
RESULT_VERSION = 2
# Conservative labels, not a legal compatibility or upstream verification engine.
PERMISSIVE = frozenset({'MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Zlib', 'Apache-2.0'})
LGPL = frozenset({'LGPL-2.1-or-later', 'LGPL-3.0-or-later'})
GPL = frozenset({'GPL-3.0-only', 'GPL-3.0-or-later'})
UNVERIFIED = ('provenance', 'actual_hashes', 'runtime_abi', 'capabilities', 'windows_tests', 'redistribution_legality', 'dependency_closure', 'configure_license_evidence')
# Narrow explicit switches; unknown enabling switches fail closed. These are
# structural categories, never evidence that real linked dependencies are safe.
FUNCTIONAL_ENABLES = frozenset({'shared', 'static', 'small', 'gray', 'runtime-cpudetect', 'asm', 'optimizations', 'debug', 'stripping', 'doc', 'ffmpeg', 'ffprobe', 'avcodec', 'avformat', 'avutil', 'avfilter', 'avdevice', 'swscale', 'swresample', 'network'})
GPL_DEPENDENCY_ENABLES = frozenset({'libx264', 'libx265', 'libxvid'})
# FFmpeg configure gates its libfdk_aac group on nonfree conditionally when GPL
# is enabled. Our stricter policy declines these dependencies in both profiles.
DECLINED_DEPENDENCY_ENABLES = frozenset({'libfdk-aac', 'decklink', 'libmpeghdec'})
IDENTIFIER = re.compile(r'[a-z][a-z0-9_-]{0,63}\Z')
HASH = re.compile(r'[0-9a-fA-F]{64}\Z')
ARGUMENT = re.compile(r'--[a-z][a-z0-9-]*(?:=[A-Za-z0-9_./:+,=%-]+)?\Z')
# A deliberately narrower ASCII subset than the Windows filesystem supports.
LEAF = re.compile(r'[A-Za-z0-9_. -]{1,240}\Z')
DEVICE = re.compile(r'(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])\Z', re.IGNORECASE)


@dataclass(frozen=True)
class Issue:
    code: str
    path: str
    message: str


@dataclass(frozen=True)
class ValidationResult:
    result_version: int
    manifest_schema_version: int | None
    status: str
    structurally_valid: bool
    errors: tuple[Issue, ...]
    inventory_constraint_status: str = 'not_supplied'
    expected_components: tuple[str, ...] | None = None
    unverified: tuple[str, ...] = UNVERIFIED + ('component_completeness',)
    summary: str = 'Declared-set self-consistency only; component completeness, provenance, actual hashes, runtime ABI/capabilities, Windows tests and redistribution legality unverified.'

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class _Invalid(Exception):
    def __init__(self, code: str, path: str, message: str):
        self.issue = Issue(code, path, message)


def _fail(code: str, path: str, message: str) -> None:
    raise _Invalid(code, path, message)


def _object(value: Any, keys: set[str], path: str) -> dict[str, Any]:
    if type(value) is not dict:
        _fail('TYPE', path, 'Expected object.')
    missing = keys - value.keys()
    if missing:
        _fail('MISSING_FIELD', path + '/' + sorted(missing)[0], 'Required field is missing.')
    if value.keys() - keys:
        _fail('UNKNOWN_FIELD', path, 'Unsupported field in strict schema.')
    return value


def _text(value: Any, path: str, identifier: bool = False) -> str:
    if not isinstance(value, str) or not value or len(value) > 2048 or value != value.strip() or any(ord(c) < 32 or ord(c) == 127 or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        _fail('TEXT', path, 'Expected nonempty trimmed text without controls or surrogate code points.')
    if identifier and not IDENTIFIER.fullmatch(value):
        _fail('IDENTIFIER', path, 'Expected lowercase ASCII identity, up to 64 characters.')
    return value


def _array(value: Any, path: str) -> list[Any]:
    if type(value) is not list or not value:
        _fail('ARRAY', path, 'Expected nonempty array.')
    return value


def _hash(value: Any, path: str) -> None:
    if not isinstance(value, str) or not HASH.fullmatch(value):
        _fail('SHA256', path, 'Expected exactly 64 hexadecimal characters; hash is not verified.')


def _license(value: Any, profile: str, path: str) -> str:
    if not isinstance(value, str) or value not in PERMISSIVE | LGPL | (GPL if profile == 'gpl' else frozenset()):
        _fail('LICENSE', path, 'License label is not in this profile\'s conservative allowlist.')
    return value


def _leaf(value: Any, path: str) -> str:
    if not isinstance(value, str) or not LEAF.fullmatch(value) or value.endswith(('.', ' ')) or value.startswith(' ') or value in {'.', '..'}:
        _fail('UNSAFE_NAME', path, 'Expected safe ASCII Windows-relative leaf name.')
    # Windows reserves the stem even with an extension or a space before it.
    if DEVICE.fullmatch(value.split('.', 1)[0].rstrip(' ')):
        _fail('UNSAFE_NAME', path, 'Windows device names are prohibited.')
    return value.casefold()


def _check_build(value: Any, build_id: str, path: str) -> None:
    if value != build_id:
        _fail('BUILD_MISMATCH', path, 'Every artifact and component must declare the same build identity.')


def _check_source(record: dict[str, Any], sources: dict[str, dict[str, Any]], profile: str, path: str) -> str:
    source_id = _text(record['source_id'], path + '/source_id', True)
    if source_id not in sources:
        _fail('SOURCE_REFERENCE', path + '/source_id', 'Unknown pinned source record.')
    license_id = _license(record['license'], profile, path + '/license')
    if license_id != sources[source_id]['license']:
        _fail('LICENSE_MISMATCH', path + '/license', 'License must match the referenced source declaration.')
    return source_id


def _validate(value: Any) -> int:
    top = _object(value, {'schema_version', 'target', 'profile', 'build', 'sources', 'required_components', 'components', 'files'}, '')
    if type(top['schema_version']) is not int or top['schema_version'] != SCHEMA_VERSION:
        _fail('UNSUPPORTED_VERSION', '/schema_version', 'Only proposed schema version 1 is supported.')
    if top['target'] != 'windows-x64':
        _fail('TARGET', '/target', 'Only windows-x64 is supported.')
    profile = top['profile']
    if not isinstance(profile, str) or profile not in {'lgpl', 'gpl'}:
        _fail('PROFILE', '/profile', 'Expected lgpl or explicitly separate gpl profile.')
    build = _object(top['build'], {'id', 'upstream_version', 'upstream_source_id', 'arguments', 'evidence_ref', 'distribution_license'}, '/build')
    build_id = _text(build['id'], '/build/id', True)
    _text(build['upstream_version'], '/build/upstream_version')
    _text(build['evidence_ref'], '/build/evidence_ref')
    distribution = build['distribution_license']
    if not isinstance(distribution, str) or distribution not in (LGPL if profile == 'lgpl' else GPL):
        _fail('DISTRIBUTION_LICENSE', '/build/distribution_license', 'Distribution license must agree with declared profile.')
    flags: set[str] = set()
    for i, argument in enumerate(_array(build['arguments'], '/build/arguments')):
        path = f'/build/arguments/{i}'
        if not isinstance(argument, str) or not ARGUMENT.fullmatch(argument):
            _fail('BUILD_ARGUMENT', path, 'Expected individual configure option as data, never a shell command.')
        flag = argument.split('=', 1)[0]
        if flag in flags:
            _fail('DUPLICATE_FLAG', path, 'Repeated configure option is ambiguous.')
        flags.add(flag)
        if flag == '--enable-nonfree' or flag.removeprefix('--enable-') in DECLINED_DEPENDENCY_ENABLES or (profile == 'lgpl' and (flag == '--enable-gpl' or flag.removeprefix('--enable-') in GPL_DEPENDENCY_ENABLES)):
            _fail('FORBIDDEN_FLAG', path, 'Forbidden profile flag, including assigned-value forms.')
        if flag in {'--enable-gpl', '--enable-version3'} and argument != flag:
            _fail('BUILD_ARGUMENT', path, 'License-changing enable options must use their exact flag form.')
    if '--enable-shared' not in build['arguments'] or '--disable-shared' in flags:
        _fail('SHARED_REQUIRED', '/build/arguments', 'Shared artifact needs explicit --enable-shared and no --disable-shared.')
    if profile == 'gpl' and ('--enable-gpl' not in flags or '--disable-gpl' in flags):
        _fail('PROFILE_FLAGS', '/build/arguments', 'Optional GPL profile requires --enable-gpl and no --disable-gpl.')
    if '--enable-version3' in flags and distribution == 'LGPL-2.1-or-later':
        _fail('PROFILE_FLAGS', '/build/distribution_license', 'Version-3 flag contradicts declared LGPL-2.1 distribution.')
    for i, argument in enumerate(build['arguments']):
        flag = argument.split('=', 1)[0]
        path = f'/build/arguments/{i}'
        if flag.startswith('--enable-'):
            feature = flag.removeprefix('--enable-')
            if feature not in FUNCTIONAL_ENABLES | GPL_DEPENDENCY_ENABLES | {'gpl', 'version3'}:
                _fail('UNAUDITED_ENABLE_FLAG', path, 'Unsupported enabling switch; dependency/license implications need separate audit.')
        if flag.startswith(('--enable-', '--disable-')):
            if argument != flag:
                _fail('BUILD_ARGUMENT', path, 'Enable/disable switches must be exact flags without assigned values.')
            opposite = '--disable-' + flag.removeprefix('--enable-') if flag.startswith('--enable-') else '--enable-' + flag.removeprefix('--disable-')
            if opposite in flags:
                _fail('CONTRADICTORY_FLAG', path, 'Contradictory enable/disable switches are not accepted.')
    sources: dict[str, dict[str, Any]] = {}
    for i, item in enumerate(_array(top['sources'], '/sources')):
        path = f'/sources/{i}'
        source = _object(item, {'id', 'project', 'revision', 'archive_sha256', 'archive_ref', 'license', 'evidence_ref'}, path)
        source_id = _text(source['id'], path + '/id', True)
        if source_id in sources:
            _fail('DUPLICATE_SOURCE', path + '/id', 'Duplicate source identity.')
        for field in ('project', 'revision', 'archive_ref', 'evidence_ref'):
            _text(source[field], path + '/' + field)
        _hash(source['archive_sha256'], path + '/archive_sha256')
        _license(source['license'], profile, path + '/license')
        if distribution == 'LGPL-2.1-or-later' and source['license'] == 'LGPL-3.0-or-later':
            _fail('LICENSE_MISMATCH', path + '/license', 'LGPL-3 declaration conflicts with LGPL-2.1 distribution.')
        sources[source_id] = source
    upstream_source_id = _text(build['upstream_source_id'], '/build/upstream_source_id', True)
    if upstream_source_id not in sources or sources[upstream_source_id]['project'] != 'FFmpeg':
        _fail('UPSTREAM_SOURCE', '/build/upstream_source_id', 'Expected a pinned source record explicitly declaring FFmpeg.')
    required: set[str] = set()
    for i, value in enumerate(_array(top['required_components'], '/required_components')):
        identity = _text(value, f'/required_components/{i}', True)
        if identity in required:
            _fail('DUPLICATE_COMPONENT', f'/required_components/{i}', 'Duplicate required component.')
        required.add(identity)
    components: dict[str, dict[str, Any]] = {}
    for i, item in enumerate(_array(top['components'], '/components')):
        path = f'/components/{i}'
        component = _object(item, {'id', 'build_id', 'source_id', 'license', 'abi'}, path)
        identity = _text(component['id'], path + '/id', True)
        if identity in components:
            _fail('DUPLICATE_COMPONENT', path + '/id', 'Duplicate component identity.')
        _check_build(component['build_id'], build_id, path + '/build_id')
        _check_source(component, sources, profile, path)
        abi = _object(component['abi'], {'version', 'evidence_ref'}, path + '/abi')
        version = abi['version']
        if type(version) is not list or len(version) != 3 or any(type(v) is not int or v < 0 or v > 65535 for v in version) or version[0] == 0:
            _fail('ABI', path + '/abi/version', 'Expected declared [major, minor, patch] integers, positive major, each at most 65535.')
        _text(abi['evidence_ref'], path + '/abi/evidence_ref')
        components[identity] = component
    if required != components.keys():
        _fail('COMPONENT_SET', '/components', 'Explicit required list must equal the declared component set.')
    inventory: dict[str, dict[str, int]] = {identity: {'dll': 0, 'header': 0, 'import_library': 0} for identity in components}
    names: set[str] = set()
    tools: set[str] = set()
    referenced_sources = {upstream_source_id}
    for i, item in enumerate(_array(top['files'], '/files')):
        path = f'/files/{i}'
        file = _object(item, {'name', 'role', 'component', 'build_id', 'source_id', 'license', 'sha256', 'notices_ref', 'replacement_ref'}, path)
        name = _leaf(file['name'], path + '/name')
        if name in names:
            _fail('DUPLICATE_FILE', path + '/name', 'Duplicate filename under case-insensitive Windows equivalence.')
        names.add(name)
        _check_build(file['build_id'], build_id, path + '/build_id')
        source_id = _check_source(file, sources, profile, path)
        referenced_sources.add(source_id)
        _hash(file['sha256'], path + '/sha256')
        for field in ('notices_ref', 'replacement_ref'):
            _text(file[field], path + '/' + field)
        role = file['role']
        if not isinstance(role, str) or role not in {'exe', 'dll', 'header', 'import_library'}:
            _fail('ROLE', path + '/role', 'Unsupported artifact role.')
        if role == 'exe':
            if name not in {'ffmpeg.exe', 'ffprobe.exe'} or file['component'] is not None or source_id != upstream_source_id:
                _fail('TOOL_INVENTORY', path, 'EXEs must be FFmpeg/ffprobe, unbound to a libav component, from the pinned upstream source.')
            tools.add(name)
        else:
            identity = _text(file['component'], path + '/component', True)
            if identity not in components:
                _fail('COMPONENT_REFERENCE', path + '/component', 'Unknown component.')
            if source_id != components[identity]['source_id'] or file['license'] != components[identity]['license']:
                _fail('COMPONENT_PROVENANCE', path, 'File source/license must match its declared component.')
            suffix = {'dll': '.dll', 'header': '.h', 'import_library': '.lib'}[role]
            if not name.endswith(suffix):
                _fail('ROLE_EXTENSION', path + '/name', 'Filename extension must match declared role.')
            inventory[identity][role] += 1
    if tools != {'ffmpeg.exe', 'ffprobe.exe'}:
        _fail('TOOL_INVENTORY', '/files', 'Both ffmpeg.exe and ffprobe.exe are required.')
    for identity, roles in inventory.items():
        if roles['dll'] != 1 or roles['import_library'] != 1 or roles['header'] < 1:
            _fail('COMPONENT_INVENTORY', '/files', 'Each component needs one DLL, one import library and at least one header.')
        referenced_sources.add(components[identity]['source_id'])
    if referenced_sources != sources.keys():
        _fail('UNREFERENCED_SOURCE', '/sources', 'Source records must be referenced by the build, components or files.')
    return SCHEMA_VERSION


class _Pairs(list):
    """Keep all JSON object pairs until a path-aware duplicate-key check."""


def _decode(value: Any, path: str = '') -> Any:
    if isinstance(value, _Pairs):
        result: dict[str, Any] = {}
        folded: set[str] = set()
        for key, item in value:
            child = path + '/' + key.replace('~', '~0').replace('/', '~1')
            if key.casefold() in folded:
                _fail('DUPLICATE_KEY', child, 'Duplicate key under case-insensitive equivalence.')
            folded.add(key.casefold())
            result[key] = _decode(item, child)
        return result
    if type(value) is list:
        return [_decode(item, f'{path}/{i}') for i, item in enumerate(value)]
    return value


def _inventory_policy(value: Any) -> frozenset[str] | None:
    if value is None:
        return None
    if type(value) not in (list, tuple, set, frozenset) or not value:
        _fail('INVENTORY_POLICY', '/external_inventory_policy', 'Expected nonempty independent component collection or None.')
    identities: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not IDENTIFIER.fullmatch(item) or item in identities:
            _fail('INVENTORY_POLICY', '/external_inventory_policy', 'Policy identities must be unique lowercase ASCII identities.')
        identities.add(item)
    return frozenset(identities)


def _result(version: int | None, errors: tuple[Issue, ...], policy: frozenset[str] | None = None, constraint: str = 'not_supplied') -> ValidationResult:
    valid = not errors
    if policy is None:
        unverified = UNVERIFIED + ('component_completeness',)
        inventory_summary = 'Declared-set self-consistency only; component completeness unverified.'
    else:
        unverified = UNVERIFIED + ('inventory_policy_correctness', 'binary_inventory_completeness')
        inventory_summary = 'Independent component-set constraint ' + constraint + '; policy correctness and actual binary inventory completeness unverified.'
    return ValidationResult(RESULT_VERSION, version, 'structurally_valid_unverified' if valid else 'invalid', valid, errors,
                            constraint, tuple(sorted(policy)) if policy is not None else None, unverified,
                            inventory_summary + ' Provenance, actual hashes, runtime ABI/capabilities, Windows tests, dependency closure, configure license evidence and redistribution legality unverified.')


def validate_json(document: str, *, expected_components: list[str] | tuple[str, ...] | set[str] | frozenset[str] | None = None) -> ValidationResult:
    """Validate supplied data; optional inventory policy comes only from caller."""
    version = None
    policy = None
    constraint = 'not_supplied' if expected_components is None else 'invalid_policy'
    try:
        # Snapshot the external collection before inspecting manifest data. There
        # is no manifest field that can introduce, replace or weaken this policy.
        policy = _inventory_policy(expected_components)
        constraint = 'not_supplied' if policy is None else 'not_checked'
        if not isinstance(document, str):
            _fail('JSON', '', 'Input must be JSON text.')
        if len(document) > 2_000_000:
            _fail('JSON_LIMIT', '', 'Manifest exceeds 2,000,000 characters.')
        def reject_constant(_: str) -> None:
            _fail('JSON', '', 'Non-finite numeric constants are not JSON.')
        value = _decode(json.loads(document, object_pairs_hook=_Pairs, parse_constant=reject_constant))
        if type(value) is dict and type(value.get('schema_version')) is int:
            version = value['schema_version']
        _validate(value)
        if policy is not None:
            if set(value['required_components']) != policy:
                constraint = 'mismatched'
                _fail('EXTERNAL_COMPONENT_SET', '/components', 'Declared component set differs from independent inventory policy (missing or extra components).')
            constraint = 'matched'
        return _result(version, (), policy, constraint)
    except _Invalid as error:
        return _result(version, (error.issue,), policy, constraint)
    except (ValueError, RecursionError):
        return _result(version, (Issue('JSON', '', 'Malformed JSON or nesting beyond parser limits.'),), policy, constraint)


class _ArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        # Do not echo arbitrary argument strings in diagnostics.
        _fail('CLI_ARGUMENT', '', 'Unsupported CLI arguments; use repeated --expected-component ID or --help.')


def main(argv: list[str] | None = None) -> int:
    """Read manifest from stdin; policy identities only from explicit argv."""
    parser = _ArgumentParser(allow_abbrev=False, description='Structural manifest validation; all artifact/provenance/runtime properties remain unverified.')
    parser.add_argument('--expected-component', action='append', default=None, metavar='ID',
                        help='independent audited inventory identity; repeat for the complete expected set')
    try:
        arguments = parser.parse_args(argv)
    except _Invalid as error:
        result = _result(None, (error.issue,))
    else:
        try:
            document = sys.stdin.read(2_000_001)
        except UnicodeError:
            result = _result(None, (Issue('JSON', '', 'Input must be decodable text.'),),
                             constraint='not_supplied' if arguments.expected_component is None else 'not_checked')
        else:
            result = validate_json(document, expected_components=arguments.expected_component)
    print(json.dumps(result.to_dict(), sort_keys=True))
    return 0 if result.structurally_valid else 1


if __name__ == '__main__':
    raise SystemExit(main())
