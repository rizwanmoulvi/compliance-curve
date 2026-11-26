// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev LOCAL HARNESS ONLY. WETH9-style wrapped native for the local OpenFour stand-in.
contract MockWBNB is ERC20 {
    constructor() ERC20("Wrapped BNB (local)", "WBNB") {}

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        _burn(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "WBNB: native send failed");
    }
}
