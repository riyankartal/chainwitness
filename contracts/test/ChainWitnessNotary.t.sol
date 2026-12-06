// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ChainWitnessNotary} from "../ChainWitnessNotary.sol";

contract NotaryHandler is Test {
    ChainWitnessNotary public notary;

    bytes32[] internal _hashes;
    mapping(bytes32 => address) public ghostSubmitter;
    mapping(bytes32 => uint256) public ghostTimestamp;
    mapping(bytes32 => bytes32) public ghostCaseIdHash;
    uint256 public failedAttempts;

    constructor(ChainWitnessNotary _notary) {
        notary = _notary;
    }

    function hashesLength() external view returns (uint256) {
        return _hashes.length;
    }

    function hashAt(uint256 i) external view returns (bytes32) {
        return _hashes[i];
    }

    function notarize(bytes32 h, string calldata caseId, uint256 actorSeed, uint256 dt) external {
        address actor = address(uint160(bound(actorSeed, 1, 5)));
        dt = bound(dt, 0, 1 days);
        skip(dt);
        if (actorSeed % 7 == 0) h = bytes32(0); // exercise zero-hash rejection

        bool alreadyKnown = ghostSubmitter[h] != address(0);
        vm.prank(actor);
        try notary.notarize(h, caseId) {
            // must only succeed for fresh, non-zero hashes
            require(!alreadyKnown && h != bytes32(0), "unexpected success");
            _hashes.push(h);
            ghostSubmitter[h] = actor;
            ghostTimestamp[h] = block.timestamp;
            ghostCaseIdHash[h] = keccak256(bytes(caseId));
        } catch {
            failedAttempts++;
            // must only fail for zero hash or duplicates
            require(alreadyKnown || h == bytes32(0), "unexpected failure");
        }
    }

    // Re-attempt on an already-notarized hash (tries to overwrite)
    function retryExisting(uint256 idx, string calldata caseId, uint256 actorSeed) external {
        if (_hashes.length == 0) return;
        bytes32 h = _hashes[bound(idx, 0, _hashes.length - 1)];
        address actor = address(uint160(bound(actorSeed, 1, 5)));
        vm.prank(actor);
        try notary.notarize(h, caseId) {
            revert("overwrite succeeded");
        } catch {
            failedAttempts++;
        }
    }
}

contract ChainWitnessNotaryTest is Test {
    ChainWitnessNotary internal notary;
    NotaryHandler internal handler;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    bytes32 internal constant H1 = keccak256("manifest-1");
    bytes32 internal constant H2 = keccak256("manifest-2");

    event Notarized(bytes32 indexed manifestHash, address indexed submitter, uint256 timestamp, string caseId);

    function setUp() public {
        notary = new ChainWitnessNotary();
        handler = new NotaryHandler(notary);
        targetContract(address(handler));
        bytes4[] memory sels = new bytes4[](2);
        sels[0] = NotaryHandler.notarize.selector;
        sels[1] = NotaryHandler.retryExisting.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sels}));
    }

    // ---------- Deployment ----------

    function test_UnknownHashIsNotFound() public view {
        (bool exists, address submitter, uint256 ts, string memory caseId) = notary.verify(H1);
        assertFalse(exists);
        assertEq(submitter, address(0));
        assertEq(ts, 0);
        assertEq(bytes(caseId).length, 0);
    }

    // ---------- notarize happy path ----------

    function test_NotarizeStoresRecord() public {
        vm.warp(1_700_000_000);
        vm.prank(alice);
        notary.notarize(H1, "CASE-001");

        (bool exists, address submitter, uint256 ts, string memory caseId) = notary.verify(H1);
        assertTrue(exists);
        assertEq(submitter, alice);
        assertEq(ts, 1_700_000_000);
        assertEq(caseId, "CASE-001");
    }

    function test_RecordsGetterMatchesVerify() public {
        vm.warp(12345);
        vm.prank(alice);
        notary.notarize(H1, "CASE-001");

        (bytes32 mh, address submitter, uint256 ts, string memory caseId, bool exists) = notary.records(H1);
        assertEq(mh, H1);
        assertEq(submitter, alice);
        assertEq(ts, 12345);
        assertEq(caseId, "CASE-001");
        assertTrue(exists);
    }

    function test_NotarizeEmitsEvent() public {
        vm.warp(999);
        vm.expectEmit(true, true, false, true, address(notary));
        emit Notarized(H1, alice, 999, "CASE-001");
        vm.prank(alice);
        notary.notarize(H1, "CASE-001");
    }

    function test_EmptyCaseIdAllowed() public {
        vm.prank(alice);
        notary.notarize(H1, "");
        (bool exists,,, string memory caseId) = notary.verify(H1);
        assertTrue(exists);
        assertEq(bytes(caseId).length, 0);
    }

    function test_MultipleHashesIndependent() public {
        vm.warp(100);
        vm.prank(alice);
        notary.notarize(H1, "A");
        vm.warp(200);
        vm.prank(bob);
        notary.notarize(H2, "B");

        (, address s1, uint256 t1, string memory c1) = notary.verify(H1);
        (, address s2, uint256 t2, string memory c2) = notary.verify(H2);
        assertEq(s1, alice);
        assertEq(t1, 100);
        assertEq(c1, "A");
        assertEq(s2, bob);
        assertEq(t2, 200);
        assertEq(c2, "B");
    }

    function test_VerifyUnaffectedByOtherHash() public {
        vm.prank(alice);
        notary.notarize(H1, "A");
        (bool exists,,,) = notary.verify(H2);
        assertFalse(exists);
    }

    // ---------- notarize reverts ----------

    function test_RevertZeroHash() public {
        vm.expectRevert(bytes("Invalid hash"));
        vm.prank(alice);
        notary.notarize(bytes32(0), "CASE");
    }

    function test_RevertDuplicateSameSender() public {
        vm.prank(alice);
        notary.notarize(H1, "CASE");
        vm.expectRevert(bytes("Already notarized"));
        vm.prank(alice);
        notary.notarize(H1, "CASE");
    }

    function test_RevertDuplicateDifferentSenderAndCaseId() public {
        vm.prank(alice);
        notary.notarize(H1, "CASE");
        vm.expectRevert(bytes("Already notarized"));
        vm.prank(bob);
        notary.notarize(H1, "OTHER");
    }

    function test_OriginalRecordUnchangedAfterFailedOverwrite() public {
        vm.warp(50);
        vm.prank(alice);
        notary.notarize(H1, "CASE");
        vm.warp(500);
        vm.prank(bob);
        try notary.notarize(H1, "EVIL") {
            fail();
        } catch {}
        (, address s, uint256 t, string memory c) = notary.verify(H1);
        assertEq(s, alice);
        assertEq(t, 50);
        assertEq(c, "CASE");
    }

    // ---------- Fuzz ----------

    function testFuzz_NotarizeThenVerify(bytes32 h, string calldata caseId, address who, uint64 ts) public {
        vm.assume(h != bytes32(0));
        vm.assume(who != address(0));
        vm.warp(ts);

        vm.expectEmit(true, true, false, true, address(notary));
        emit Notarized(h, who, ts, caseId);
        vm.prank(who);
        notary.notarize(h, caseId);

        (bool exists, address submitter, uint256 t, string memory c) = notary.verify(h);
        assertTrue(exists);
        assertEq(submitter, who);
        assertEq(t, uint256(ts));
        assertEq(c, caseId);
    }

    function testFuzz_SecondNotarizeAlwaysReverts(bytes32 h, string calldata c1, string calldata c2, address a, address b)
        public
    {
        vm.assume(h != bytes32(0));
        vm.prank(a);
        notary.notarize(h, c1);
        vm.expectRevert(bytes("Already notarized"));
        vm.prank(b);
        notary.notarize(h, c2);
    }

    function testFuzz_DistinctHashesDoNotCollide(bytes32 h1, bytes32 h2, address a, address b) public {
        vm.assume(h1 != bytes32(0) && h2 != bytes32(0) && h1 != h2);
        vm.prank(a);
        notary.notarize(h1, "one");
        vm.prank(b);
        notary.notarize(h2, "two");
        (, address s1,, string memory c1) = notary.verify(h1);
        (, address s2,, string memory c2) = notary.verify(h2);
        assertEq(s1, a);
        assertEq(s2, b);
        assertEq(c1, "one");
        assertEq(c2, "two");
    }

    function testFuzz_UnnotarizedNeverExists(bytes32 h) public view {
        (bool exists,,,) = notary.verify(h);
        assertFalse(exists);
    }

    // ---------- Invariants ----------

    // Every successfully notarized record is immutable and matches what was first written.
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 40
    function invariant_RecordsImmutableAndMatchGhost() public view {
        uint256 n = handler.hashesLength();
        for (uint256 i = 0; i < n; i++) {
            bytes32 h = handler.hashAt(i);
            (bool exists, address submitter, uint256 ts, string memory caseId) = notary.verify(h);
            assertTrue(exists);
            assertEq(submitter, handler.ghostSubmitter(h));
            assertEq(ts, handler.ghostTimestamp(h));
            assertEq(keccak256(bytes(caseId)), handler.ghostCaseIdHash(h));
        }
    }

    // The zero hash can never be notarized.
    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 40
    function invariant_ZeroHashNeverExists() public view {
        (bool exists,,,) = notary.verify(bytes32(0));
        assertFalse(exists);
    }
}
