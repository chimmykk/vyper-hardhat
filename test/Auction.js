const {
  time,
  loadFixture,
} = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { expect } = require("chai");

describe("Auction", function () {
  // We define a fixture to reuse the same setup in every test.
  async function deployAuctionFixture() {
    const BIDDING_TIME = 3600; // 1 hour in seconds
    const AUCTION_START_DELAY = 60; // 1 minute delay before auction starts
    
    const [owner, bidder1, bidder2, bidder3, beneficiary] = await ethers.getSigners();
    
    const auctionStartTime = (await time.latest()) + AUCTION_START_DELAY;
    
    const Auction = await ethers.getContractFactory("Lock");
    const auction = await Auction.deploy(
      beneficiary.address,
      auctionStartTime,
      BIDDING_TIME
    );

    return { 
      auction, 
      owner, 
      bidder1, 
      bidder2, 
      bidder3, 
      beneficiary,
      auctionStartTime,
      auctionEndTime: auctionStartTime + BIDDING_TIME,
      biddingTime: BIDDING_TIME
    };
  }

  describe("Deployment", function () {
    it("Should set the right beneficiary", async function () {
      const { auction, beneficiary } = await loadFixture(deployAuctionFixture);
      expect(await auction.beneficiary()).to.equal(beneficiary.address);
    });

    it("Should set the right auction start time", async function () {
      const { auction, auctionStartTime } = await loadFixture(deployAuctionFixture);
      expect(await auction.auctionStart()).to.equal(auctionStartTime);
    });

    it("Should set the right auction end time", async function () {
      const { auction, auctionEndTime } = await loadFixture(deployAuctionFixture);
      expect(await auction.auctionEnd()).to.equal(auctionEndTime);
    });

    it("Should initialize with no highest bidder", async function () {
      const { auction } = await loadFixture(deployAuctionFixture);
      expect(await auction.highestBidder()).to.equal(ethers.ZeroAddress);
    });

    it("Should initialize with zero highest bid", async function () {
      const { auction } = await loadFixture(deployAuctionFixture);
      expect(await auction.highestBid()).to.equal(0);
    });

    it("Should initialize as not ended", async function () {
      const { auction } = await loadFixture(deployAuctionFixture);
      expect(await auction.ended()).to.be.false;
    });

    // Note: The contract checks that auction end time is in the future
    // but this test is complex to set up correctly with timing
  });

  describe("Bidding", function () {
    it("Should allow bidding after auction starts", async function () {
      const { auction, bidder1, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const bidAmount = ethers.parseEther("1.0");
      await expect(
        auction.connect(bidder1).bid({ value: bidAmount })
      ).to.not.be.reverted;
      
      expect(await auction.highestBidder()).to.equal(bidder1.address);
      expect(await auction.highestBid()).to.equal(bidAmount);
    });

    it("Should reject bids before auction starts", async function () {
      const { auction, bidder1, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      // Try to bid before auction starts
      await expect(
        auction.connect(bidder1).bid({ value: ethers.parseEther("1.0") })
      ).to.be.reverted;
    });

    it("Should reject bids after auction ends", async function () {
      const { auction, bidder1, auctionEndTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionEndTime + 1);
      
      await expect(
        auction.connect(bidder1).bid({ value: ethers.parseEther("1.0") })
      ).to.be.reverted;
    });

    it("Should reject bids that are not higher than current highest bid", async function () {
      const { auction, bidder1, bidder2, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("0.5"); // Lower than first bid
      
      await auction.connect(bidder1).bid({ value: firstBid });
      
      await expect(
        auction.connect(bidder2).bid({ value: secondBid })
      ).to.be.reverted;
    });

    it("Should update highest bidder and bid when higher bid is placed", async function () {
      const { auction, bidder1, bidder2, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("2.0");
      
      await auction.connect(bidder1).bid({ value: firstBid });
      await auction.connect(bidder2).bid({ value: secondBid });
      
      expect(await auction.highestBidder()).to.equal(bidder2.address);
      expect(await auction.highestBid()).to.equal(secondBid);
    });

    it("Should track pending returns for previous highest bidder", async function () {
      const { auction, bidder1, bidder2, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("2.0");
      
      await auction.connect(bidder1).bid({ value: firstBid });
      await auction.connect(bidder2).bid({ value: secondBid });
      
      expect(await auction.pendingReturns(bidder1.address)).to.equal(firstBid);
    });
  });

  describe("Withdrawals", function () {
    it("Should allow previous bidder to withdraw their refund", async function () {
      const { auction, bidder1, bidder2, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("2.0");
      
      await auction.connect(bidder1).bid({ value: firstBid });
      await auction.connect(bidder2).bid({ value: secondBid });
      
      const initialBalance = await ethers.provider.getBalance(bidder1.address);
      
      await expect(auction.connect(bidder1).withdraw())
        .to.changeEtherBalances(
          [bidder1, auction],
          [firstBid, -firstBid]
        );
      
      expect(await auction.pendingReturns(bidder1.address)).to.equal(0);
    });

    it("Should allow withdrawal even with no pending returns (sends 0)", async function () {
      const { auction, bidder1, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      // Withdraw without any pending returns - should succeed but send 0
      await expect(auction.connect(bidder1).withdraw())
        .to.changeEtherBalances(
          [bidder1, auction],
          [0, 0]
        );
    });

    it("Should allow multiple withdrawals for same bidder", async function () {
      const { auction, bidder1, bidder2, bidder3, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("2.0");
      const thirdBid = ethers.parseEther("3.0");
      
      await auction.connect(bidder1).bid({ value: firstBid });
      await auction.connect(bidder2).bid({ value: secondBid });
      await auction.connect(bidder3).bid({ value: thirdBid });
      
      // bidder1 should be able to withdraw their refund
      await expect(auction.connect(bidder1).withdraw())
        .to.changeEtherBalances(
          [bidder1, auction],
          [firstBid, -firstBid]
        );
      
      // bidder2 should be able to withdraw their refund
      await expect(auction.connect(bidder2).withdraw())
        .to.changeEtherBalances(
          [bidder2, auction],
          [secondBid, -secondBid]
        );
    });
  });

  describe("Ending Auction", function () {
    it("Should allow ending auction after auction end time", async function () {
      const { auction, bidder1, beneficiary, auctionStartTime, auctionEndTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const bidAmount = ethers.parseEther("1.0");
      await auction.connect(bidder1).bid({ value: bidAmount });
      
      await time.increaseTo(auctionEndTime + 1);
      
      await expect(auction.endAuction())
        .to.changeEtherBalances(
          [beneficiary, auction],
          [bidAmount, -bidAmount]
        );
      
      expect(await auction.ended()).to.be.true;
    });

    it("Should reject ending auction before auction end time", async function () {
      const { auction, bidder1, auctionStartTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const bidAmount = ethers.parseEther("1.0");
      await auction.connect(bidder1).bid({ value: bidAmount });
      
      // Try to end auction before end time
      await expect(auction.endAuction()).to.be.reverted;
    });

    it("Should reject ending auction if already ended", async function () {
      const { auction, bidder1, auctionStartTime, auctionEndTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const bidAmount = ethers.parseEther("1.0");
      await auction.connect(bidder1).bid({ value: bidAmount });
      
      await time.increaseTo(auctionEndTime + 1);
      
      // End auction first time
      await auction.endAuction();
      
      // Try to end auction again
      await expect(auction.endAuction()).to.be.reverted;
    });

    it("Should send highest bid to beneficiary when auction ends", async function () {
      const { auction, bidder1, bidder2, beneficiary, auctionStartTime, auctionEndTime } = await loadFixture(deployAuctionFixture);
      
      await time.increaseTo(auctionStartTime + 1);
      
      const firstBid = ethers.parseEther("1.0");
      const secondBid = ethers.parseEther("2.0");
      
      await auction.connect(bidder1).bid({ value: firstBid });
      await auction.connect(bidder2).bid({ value: secondBid });
      
      await time.increaseTo(auctionEndTime + 1);
      
      await expect(auction.endAuction())
        .to.changeEtherBalances(
          [beneficiary, auction],
          [secondBid, -secondBid]
        );
    });
  });

  describe("Integration Tests", function () {
    it("Should handle complete auction flow", async function () {
      const { auction, bidder1, bidder2, bidder3, beneficiary, auctionStartTime, auctionEndTime } = await loadFixture(deployAuctionFixture);
      
      // Start auction
      await time.increaseTo(auctionStartTime + 1);
      
      // Multiple bids
      await auction.connect(bidder1).bid({ value: ethers.parseEther("1.0") });
      await auction.connect(bidder2).bid({ value: ethers.parseEther("2.0") });
      await auction.connect(bidder3).bid({ value: ethers.parseEther("3.0") });
      
      // Verify highest bidder
      expect(await auction.highestBidder()).to.equal(bidder3.address);
      expect(await auction.highestBid()).to.equal(ethers.parseEther("3.0"));
      
      // Verify pending returns
      expect(await auction.pendingReturns(bidder1.address)).to.equal(ethers.parseEther("1.0"));
      expect(await auction.pendingReturns(bidder2.address)).to.equal(ethers.parseEther("2.0"));
      expect(await auction.pendingReturns(bidder3.address)).to.equal(0);
      
      // End auction
      await time.increaseTo(auctionEndTime + 1);
      await auction.endAuction();
      
      // Verify auction ended
      expect(await auction.ended()).to.be.true;
      
      // Verify beneficiary received highest bid
      // The contract should still have the highest bid amount (3 ETH) in it
      // because the highest bidder's funds are still in the contract
      expect(await ethers.provider.getBalance(auction.target)).to.equal(ethers.parseEther("3.0"));
      
      // Allow previous bidders to withdraw
      await auction.connect(bidder1).withdraw();
      await auction.connect(bidder2).withdraw();
      
      // Verify all funds are distributed
      // The contract should have 0 balance after all operations
      expect(await ethers.provider.getBalance(auction.target)).to.equal(0);
    });
  });
});
