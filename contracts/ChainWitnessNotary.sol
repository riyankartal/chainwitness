// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract ChainWitnessNotary {
    struct Record {
        bytes32 manifestHash;
        address submitter;
        uint256 timestamp;
        string caseId;
        bool exists;
    }

    mapping(bytes32 => Record) public records;

    event Notarized(
        bytes32 indexed manifestHash,
        address indexed submitter,
        uint256 timestamp,
        string caseId
    );

    function notarize(bytes32 manifestHash, string calldata caseId) external {
        require(manifestHash != bytes32(0), "Invalid hash");
        require(!records[manifestHash].exists, "Already notarized");

        records[manifestHash] = Record({
            manifestHash: manifestHash,
            submitter: msg.sender,
            timestamp: block.timestamp,
            caseId: caseId,
            exists: true
        });

        emit Notarized(manifestHash, msg.sender, block.timestamp, caseId);
    }

    function verify(bytes32 manifestHash) external view returns (
        bool exists,
        address submitter,
        uint256 timestamp,
        string memory caseId
    ) {
        Record memory r = records[manifestHash];
        return (r.exists, r.submitter, r.timestamp, r.caseId);
    }
}
