import { createActor } from "xstate";
import { describe, expect, it } from "vitest";
import { contextFromSearch, demoMachine, initialContext, manualContract, safeRestore } from "./demoMachine";

describe("Demo Atelier contracts", () => {
  it("opens old and canonical task links in the same simulation without executing steps", () => {
    for (const [alias, canonical] of [["overview", "action_overview"], ["transfer", "transferencia"]]) {
      for (const lang of ["es", "en", "pt"]) {
        const fromAlias = contextFromSearch("?lang=" + lang + "&flow=" + alias);
        const native = contextFromSearch("?lang=" + lang + "&flow=" + canonical);
        expect(fromAlias.flow).toBe(canonical);
        expect(fromAlias).toEqual(native);
        expect(fromAlias.stepIndex).toBe(0);
        expect(fromAlias.world.events).toEqual(initialContext.world.events);
      }
    }
    expect(contextFromSearch("?flow=unknown").flow).toBe(initialContext.flow);
  });

  it("exposes all approved flows and excludes manual annotations", () => {
    expect(Object.keys(manualContract.flows)).toHaveLength(12);
    const slides = Object.values(manualContract.flows).flatMap((flow) => flow.source_slides);
    expect(slides).not.toContain(100);
    expect(slides).not.toContain(101);
  });

  it("contains localized copy and sanitized asset ids", () => {
    const steps = Object.values(manualContract.flows).flatMap((flow) => flow.steps);
    expect(steps.length).toBeGreaterThanOrEqual(149);
    for (const step of steps) {
      expect(step.copy.es.title).toBeTruthy();
      expect(step.copy.en.title).toBeTruthy();
      expect(step.copy.pt.title).toBeTruthy();
      expect(step.asset_id).toMatch(/^[a-z0-9][a-z0-9-]+$/);
    }
  });

  it("uses Curvas as the coherent artwork fixture across the complete demo", () => {
    expect(initialContext.world.artwork).toEqual(expect.objectContaining({
      artworkId: "ARTWORK-DEMO-CURVAS-001",
      title: "Curvas",
      author: "Jorge Norberto Leporace",
      ownerDisplayName: "Gabriel Mucchiut",
      type: "painting",
      creationYear: "2020",
      series: {
        es: "Colección personal",
        en: "Personal collection",
        pt: "Coleção pessoal",
      },
    }));
    expect(initialContext.world.artwork.images[0].assetPath).toBe("/fixtures/curvas.png");
    expect(initialContext.world.currentOwnerRef).toBe("OWNER-DEMO-GABRIEL");
  });

  it("keeps the selected load mode in session state", () => {
    const actor = createActor(demoMachine, { input: structuredClone(initialContext) }).start();
    actor.send({ type: "SELECT_FLOW", flow: "carga_obra" });
    actor.send({ type: "SET_LOAD_DRAFT", mode: "managed", delegatingOwnerDisplayName: "María Torres (owner sintético)" });

    expect(actor.getSnapshot().context.world.loadDraft).toEqual({
      mode: "managed",
      delegatingOwnerDisplayName: "María Torres (owner sintético)",
    });
  });

  it("preserves dynamic artwork edits when the user moves from preload to Mint", () => {
    const actor = createActor(demoMachine, { input: structuredClone(initialContext) }).start();
    actor.send({ type: "SELECT_FLOW", flow: "carga_obra" });
    actor.send({ type: "UPDATE_ARTWORK", patch: { title: "Curvas del Sur", creationYear: "2021" } });
    actor.send({ type: "SELECT_FLOW", flow: "mint" });

    expect(actor.getSnapshot().context.world.artwork.title).toBe("Curvas del Sur");
    expect(actor.getSnapshot().context.world.artwork.creationYear).toBe("2021");
    expect(actor.getSnapshot().context.world.artwork.author).toBe("Jorge Norberto Leporace");
  });

  it("repairs the former Ecos del rio fixture during session migration", () => {
    const legacy = structuredClone(initialContext) as any;
    delete legacy.world.artwork;
    legacy.world.artworkTitle = "Ecos del río";
    legacy.world.artworkAuthor = "Alex Rivera";
    legacy.world.artworkType = "painting";
    legacy.world.currentOwnerRef = "OWNER-DEMO-ALEX";

    const restored = safeRestore(JSON.stringify(legacy));
    expect(restored?.world.artwork.title).toBe("Curvas");
    expect(restored?.world.artwork.author).toBe("Jorge Norberto Leporace");
    expect(restored?.world.currentOwnerRef).toBe("OWNER-DEMO-GABRIEL");
  });

  it("keeps transfer voucher-free", () => {
    const context = structuredClone(initialContext);
    context.flow = "transferencia";
    context.stepIndex = manualContract.flows.transferencia.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "minted";
    context.world.transferDraft = {
      destinationType: "tokenizart_user",
      recipientVerified: true,
      externalWarningAccepted: false,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;
    expect(result.vouchers).toEqual({ mint: 2, certify: 2, nfc: 1 });
    expect(result.artworkStatus).toBe("transferred");
    expect(result.currentOwnerRef).toBe("OWNER-DEMO-COLLECTOR");
    expect(result.transferReceipts).toEqual([expect.objectContaining({
      receiptId: "TRANSFER-DEMO-001",
      destinationType: "tokenizart_user",
      previousOwnerRef: "OWNER-DEMO-GABRIEL",
      newOwnerRef: "OWNER-DEMO-COLLECTOR",
      atelierManagement: "inside_atelier",
      vouchersConsumed: 0,
      transactionRef: "TX-DEMO-TRANSFER-001",
    })]);
  });

  it("consumes the matching voucher only on completed eligible flows", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "loaded";
    context.world.mintDraft.reviewConfirmed = true;
    context.world.mintDraft.credentialPrepared = true;
    context.world.mintDraft.signatureConfirmed = true;
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.world.artworkStatus).toBe("minted");
    expect(actor.getSnapshot().context.world.vouchers.mint).toBe(1);
    expect(actor.getSnapshot().context.world.vouchers.certify).toBe(2);
  });

  it("blocks an action when its prerequisites are missing", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("account_required");
    expect(actor.getSnapshot().context.world.artworkStatus).toBe("none");
    expect(actor.getSnapshot().context.world.events).not.toContain("mint.completed");
  });

  it("keeps completed actions idempotent", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "loaded";
    context.world.mintDraft.reviewConfirmed = true;
    context.world.mintDraft.credentialPrepared = true;
    context.world.mintDraft.signatureConfirmed = true;
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.world.vouchers.mint).toBe(1);
    expect(actor.getSnapshot().context.world.events.filter((event) => event === "mint.completed")).toHaveLength(1);
  });

  it("requires review and simulated signature before Mint", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "loaded";
    const actor = createActor(demoMachine, { input: context }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("mint_review_required");
    actor.send({ type: "SET_MINT_DRAFT", reviewConfirmed: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("mint_credential_required");
    actor.send({ type: "SET_MINT_DRAFT", credentialPrepared: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("mint_confirmation_required");
    expect(actor.getSnapshot().context.world.artworkStatus).toBe("loaded");
  });

  it("records an authorized batch Mint and consumes two vouchers exactly once", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "loaded";
    context.world.mintDraft = {
      actorId: "authorized_manager",
      mode: "batch",
      reviewConfirmed: true,
      credentialPrepared: true,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.artworkStatus).toBe("minted");
    expect(result.vouchers.mint).toBe(0);
    expect(result.mintReceipts).toEqual([expect.objectContaining({
      receiptId: "MINT-DEMO-001",
      actorId: "authorized_manager",
      mode: "batch",
      artworkCount: 2,
      vouchersConsumed: 2,
      networkRef: "gnosis-simulated",
      tokenRef: "TOKEN-DEMO-001",
      transactionRef: "TX-DEMO-MINT-001",
      metadataRef: "IPFS-DEMO-001",
    })]);
  });

  it("blocks batch Mint when only one Mint voucher is available", () => {
    const context = structuredClone(initialContext);
    context.flow = "mint";
    context.stepIndex = manualContract.flows.mint.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "loaded";
    context.world.vouchers.mint = 1;
    context.world.mintDraft = {
      actorId: "owner_artist",
      mode: "batch",
      reviewConfirmed: true,
      credentialPrepared: true,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });

    expect(actor.getSnapshot().context.errorCode).toBe("missing_voucher");
    expect(actor.getSnapshot().context.world.mintReceipts).toHaveLength(0);
    expect(actor.getSnapshot().context.world.artworkStatus).toBe("loaded");
  });

  it("normalizes legacy sessions without Mint, NFC, transfer, privacy, voucher or Certify result fields", () => {
    const legacy = structuredClone(initialContext) as any;
    delete legacy.world.mintDraft;
    delete legacy.world.mintReceipts;
    delete legacy.world.nfcDraft;
    delete legacy.world.nfcReceipts;
    delete legacy.world.currentOwnerRef;
    delete legacy.world.transferDraft;
    delete legacy.world.transferReceipts;
    delete legacy.world.privacyDraft;
    delete legacy.world.privacyReceipts;
    delete legacy.world.voucherDraft;
    delete legacy.world.voucherReceipts;
    delete legacy.world.certifyDraft;
    delete legacy.world.certifications;
    const restored = safeRestore(JSON.stringify(legacy));

    expect(restored?.world.mintDraft).toEqual({
      actorId: "owner_artist",
      mode: "single",
      reviewConfirmed: false,
      credentialPrepared: false,
      signatureConfirmed: false,
    });
    expect(restored?.world.mintReceipts).toEqual([]);
    expect(restored?.world.nfcDraft).toEqual({
      actorId: "owner_artist",
      tagState: "ready_to_link",
      scanConfirmed: false,
      signatureConfirmed: false,
    });
    expect(restored?.world.nfcReceipts).toEqual([]);
    expect(restored?.world.currentOwnerRef).toBe("OWNER-DEMO-GABRIEL");
    expect(restored?.world.transferDraft).toEqual({
      destinationType: "tokenizart_user",
      recipientVerified: false,
      externalWarningAccepted: false,
      signatureConfirmed: false,
    });
    expect(restored?.world.transferReceipts).toEqual([]);
    expect(restored?.world.privacyDraft).toEqual({
      galleryVisible: false,
      technicalSheetVisible: true,
      mintVisible: true,
      nfcVisible: true,
      certifyVisibility: { authenticity: true, exhibition: true, condition: true },
      previewAudience: "visitor",
      ownerConfirmed: false,
    });
    expect(restored?.world.privacyReceipts).toEqual([]);
    expect(restored?.world.voucherDraft).toEqual({ productId: "starter_kit", creditConfirmed: false });
    expect(restored?.world.voucherReceipts).toEqual([]);
    expect(restored?.world.certifyDraft).toEqual({
      actorId: "expert",
      typeId: "authenticity",
      visibility: "public",
      requestConfirmed: false,
      certifierAccepted: false,
      description: {
        es: "Informe de autenticidad de práctica referido a la obra Curvas.",
        en: "Practice authenticity report concerning the artwork Curvas.",
        pt: "Relatório de autenticidade de prática referente à obra Curvas.",
      },
      evidenceAttached: false,
      evidenceFileName: "informe-autenticidad-demo.pdf",
      credentialPrepared: false,
      signatureConfirmed: false,
    });
    expect(restored?.world.certifications).toEqual([]);
  });

  it("migrates historical privacy receipts with Mint and NFC visible only when Gallery was visible", () => {
    const legacy = structuredClone(initialContext) as any;
    legacy.world.privacyReceipts = [{
      receiptId: "PRIVACY-DEMO-001",
      galleryVisible: true,
      technicalSheetVisible: true,
      publicCertifyIds: ["authenticity"],
      ownerOnlyCertifyIds: ["exhibition", "condition"],
      completedAt: "2026-07-17T12:00:00.000Z",
    }, {
      receiptId: "PRIVACY-DEMO-002",
      galleryVisible: false,
      technicalSheetVisible: false,
      publicCertifyIds: [],
      ownerOnlyCertifyIds: ["authenticity", "exhibition", "condition"],
      completedAt: "2026-07-17T12:00:00.000Z",
    }];

    const restored = safeRestore(JSON.stringify(legacy));

    expect(restored?.world.privacyReceipts[0]).toEqual(expect.objectContaining({
      mintVisible: true,
      nfcVisible: true,
    }));
    expect(restored?.world.privacyReceipts[1]).toEqual(expect.objectContaining({
      mintVisible: false,
      nfcVisible: false,
    }));
  });

  it("records a synthetic Certify actor, evidence and owner visibility exactly once", () => {
    const context = structuredClone(initialContext);
    context.flow = "certify";
    context.stepIndex = manualContract.flows.certify.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "minted";
    context.world.certifyDraft = {
      actorId: "gallery_museum",
      typeId: "exhibition",
      visibility: "owner",
      requestConfirmed: true,
      certifierAccepted: true,
      description: {
        es: "La obra Curvas participó en la exhibición sintética de práctica.",
        en: "The artwork Curvas participated in the synthetic practice exhibition.",
        pt: "A obra Curvas participou da exposição sintética de prática.",
      },
      evidenceAttached: true,
      evidenceFileName: "constancia-exhibicion-demo.pdf",
      credentialPrepared: true,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.artworkStatus).toBe("certified");
    expect(result.certifyVisible).toBe(false);
    expect(result.vouchers.certify).toBe(1);
    expect(result.certifications).toEqual([expect.objectContaining({
      certificationId: "CERT-DEMO-001",
      actorId: "gallery_museum",
      typeId: "exhibition",
      visibility: "owner",
      description: "La obra Curvas participó en la exhibición sintética de práctica.",
      evidenceFileName: "constancia-exhibicion-demo.pdf",
      evidenceAssetId: "evidence-exhibition-demo",
      vouchersConsumed: 1,
      transactionRef: "TX-DEMO-CERTIFY-001",
    })]);
  });

  it("requires the complete two-actor Certify sequence before creating provenance", () => {
    const context = structuredClone(initialContext);
    context.flow = "certify";
    context.stepIndex = manualContract.flows.certify.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "minted";
    const actor = createActor(demoMachine, { input: context }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("certify_request_required");
    actor.send({ type: "SET_CERTIFY_DRAFT", requestConfirmed: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("certify_acceptance_required");
    actor.send({ type: "SET_CERTIFY_DRAFT", certifierAccepted: true, evidenceAttached: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("certify_credential_required");
    actor.send({ type: "SET_CERTIFY_DRAFT", credentialPrepared: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("certify_confirmation_required");
    actor.send({ type: "SET_CERTIFY_DRAFT", signatureConfirmed: true });
    actor.send({ type: "COMPLETE_STEP" });

    expect(actor.getSnapshot().context.world.artworkStatus).toBe("certified");
    expect(actor.getSnapshot().context.world.certifications).toHaveLength(1);
  });

  it("requires a mobile scan and simulated signature before NFC linking", () => {
    const context = structuredClone(initialContext);
    context.flow = "chip";
    context.stepIndex = manualContract.flows.chip.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "minted";
    const actor = createActor(demoMachine, { input: context }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("nfc_scan_required");
    actor.send({ type: "SET_NFC_DRAFT", scanConfirmed: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("nfc_confirmation_required");
    expect(actor.getSnapshot().context.world.artworkStatus).toBe("minted");
  });

  it.each([
    ["linked_artwork", "nfc_already_linked"],
    ["not_tokenizart", "nfc_not_tokenizart"],
  ] as const)("blocks the %s NFC state without consuming a voucher", (tagState, errorCode) => {
    const context = structuredClone(initialContext);
    context.flow = "chip";
    context.stepIndex = manualContract.flows.chip.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "minted";
    context.world.nfcDraft = { actorId: "owner_artist", tagState, scanConfirmed: true, signatureConfirmed: true };
    const actor = createActor(demoMachine, { input: context }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe(errorCode);
    expect(actor.getSnapshot().context.world.vouchers.nfc).toBe(1);
    expect(actor.getSnapshot().context.world.nfcReceipts).toHaveLength(0);
  });

  it("links a Ready to link tag and creates one deterministic NFC receipt", () => {
    const context = structuredClone(initialContext);
    context.flow = "chip";
    context.stepIndex = manualContract.flows.chip.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "certified";
    context.world.nfcDraft = {
      actorId: "authorized_certifier",
      tagState: "ready_to_link",
      scanConfirmed: true,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.artworkStatus).toBe("tagged");
    expect(result.vouchers.nfc).toBe(0);
    expect(result.nfcReceipts).toEqual([expect.objectContaining({
      receiptId: "NFC-DEMO-001",
      actorId: "authorized_certifier",
      tagState: "linked_artwork",
      vouchersConsumed: 1,
      networkRef: "gnosis-simulated",
      tagRef: "TAG-DEMO-001",
      certificationRef: "CERT-NFC-DEMO-001",
      tokenRef: "TOKEN-DEMO-001",
      transactionRef: "TX-DEMO-NFC-001",
    })]);
    expect(result.events.filter((event) => event === "chip.completed")).toHaveLength(1);
  });

  it("requires recipient, external boundary and simulated signature in order", () => {
    const context = structuredClone(initialContext);
    context.flow = "transferencia";
    context.stepIndex = manualContract.flows.transferencia.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "tagged";
    context.world.transferDraft.destinationType = "external_wallet";
    const actor = createActor(demoMachine, { input: context }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("transfer_recipient_required");
    actor.send({ type: "SET_TRANSFER_DRAFT", recipientVerified: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("transfer_external_warning_required");
    actor.send({ type: "SET_TRANSFER_DRAFT", externalWarningAccepted: true });
    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("transfer_confirmation_required");
    expect(actor.getSnapshot().context.world.transferReceipts).toHaveLength(0);
  });

  it("records the external-wallet boundary without consuming vouchers", () => {
    const context = structuredClone(initialContext);
    context.flow = "transferencia";
    context.stepIndex = manualContract.flows.transferencia.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.artworkStatus = "certified";
    context.world.transferDraft = {
      destinationType: "external_wallet",
      recipientVerified: true,
      externalWarningAccepted: true,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.vouchers).toEqual({ mint: 2, certify: 2, nfc: 1 });
    expect(result.transferReceipts).toEqual([expect.objectContaining({
      destinationType: "external_wallet",
      newOwnerRef: "OWNER-DEMO-EXTERNAL",
      destinationWalletRef: "0xEXTERNAL-DEMO-0001",
      atelierManagement: "outside_atelier",
      vouchersConsumed: 0,
    })]);
  });

  it("requires an artwork and explicit owner confirmation before changing privacy", () => {
    const missingArtwork = structuredClone(initialContext);
    missingArtwork.flow = "privacy";
    missingArtwork.stepIndex = manualContract.flows.privacy.steps.length - 1;
    missingArtwork.world.accountStatus = "active";
    const actor = createActor(demoMachine, { input: missingArtwork }).start();

    actor.send({ type: "COMPLETE_STEP" });
    expect(actor.getSnapshot().context.errorCode).toBe("privacy_artwork_required");

    const missingConfirmation = structuredClone(missingArtwork);
    missingConfirmation.world.artworkStatus = "certified";
    const confirmedActor = createActor(demoMachine, { input: missingConfirmation }).start();
    confirmedActor.send({ type: "COMPLETE_STEP" });
    expect(confirmedActor.getSnapshot().context.errorCode).toBe("privacy_confirmation_required");
    expect(confirmedActor.getSnapshot().context.world.privacyReceipts).toHaveLength(0);
  });

  it("records partial public visibility while the owner retains every Certify", () => {
    const context = structuredClone(initialContext);
    context.flow = "privacy";
    context.stepIndex = manualContract.flows.privacy.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.artworkStatus = "certified";
    context.world.privacyDraft = {
      galleryVisible: true,
      technicalSheetVisible: true,
      mintVisible: true,
      nfcVisible: false,
      certifyVisibility: { authenticity: true, exhibition: true, condition: false },
      previewAudience: "visitor",
      ownerConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.galleryVisible).toBe(true);
    expect(result.certifyVisible).toBe(true);
    expect(result.privacyReceipts).toEqual([expect.objectContaining({
      receiptId: "PRIVACY-DEMO-001",
      galleryVisible: true,
      technicalSheetVisible: true,
      mintVisible: true,
      nfcVisible: false,
      publicCertifyIds: ["authenticity", "exhibition"],
      ownerOnlyCertifyIds: ["condition"],
    })]);
    expect(result.events.filter((event) => event === "privacy.completed")).toHaveLength(1);
  });

  it("hides the complete public artwork view when Gallery is disabled", () => {
    const context = structuredClone(initialContext);
    context.flow = "privacy";
    context.stepIndex = manualContract.flows.privacy.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.artworkStatus = "tagged";
    context.world.privacyDraft.galleryVisible = false;
    context.world.privacyDraft.ownerConfirmed = true;
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    const receipt = actor.getSnapshot().context.world.privacyReceipts[0];

    expect(receipt.publicCertifyIds).toEqual([]);
    expect(receipt.ownerOnlyCertifyIds).toEqual(["authenticity", "exhibition", "condition"]);
    expect(receipt.technicalSheetVisible).toBe(false);
    expect(receipt.mintVisible).toBe(false);
    expect(receipt.nfcVisible).toBe(false);
  });

  it("keeps one artwork coherent through Load, Mint, Certify, NFC, Privacy and Transfer", () => {
    const context = structuredClone(initialContext);
    context.world.accountStatus = "active";
    context.world.walletStatus = "backed_up";
    context.world.mintDraft = {
      actorId: "owner_artist",
      mode: "single",
      reviewConfirmed: true,
      credentialPrepared: true,
      signatureConfirmed: true,
    };
    context.world.certifyDraft = {
      ...context.world.certifyDraft,
      requestConfirmed: true,
      certifierAccepted: true,
      evidenceAttached: true,
      credentialPrepared: true,
      signatureConfirmed: true,
    };
    context.world.nfcDraft = {
      actorId: "owner_artist",
      tagState: "ready_to_link",
      scanConfirmed: true,
      signatureConfirmed: true,
    };
    context.world.privacyDraft = {
      galleryVisible: true,
      technicalSheetVisible: true,
      mintVisible: true,
      nfcVisible: false,
      certifyVisibility: { authenticity: true, exhibition: false, condition: false },
      previewAudience: "visitor",
      ownerConfirmed: true,
    };
    context.world.transferDraft = {
      destinationType: "tokenizart_user",
      recipientVerified: true,
      externalWarningAccepted: false,
      signatureConfirmed: true,
    };
    const actor = createActor(demoMachine, { input: context }).start();

    for (const flow of ["carga_obra", "mint", "certify", "chip", "privacy", "transferencia"]) {
      actor.send({ type: "SELECT_FLOW", flow });
      for (let index = 1; index < manualContract.flows[flow].steps.length; index += 1) {
        actor.send({ type: "NEXT" });
      }
      actor.send({ type: "COMPLETE_STEP" });
      expect(actor.getSnapshot().context.errorCode).toBeNull();
    }

    const result = actor.getSnapshot().context.world;
    expect(result.artwork.title).toBe("Curvas");
    expect(result.artwork.author).toBe("Jorge Norberto Leporace");
    expect(result.artworkStatus).toBe("transferred");
    expect(result.vouchers).toEqual({ mint: 1, certify: 1, nfc: 0 });
    expect(result.mintReceipts).toHaveLength(1);
    expect(result.certifications).toHaveLength(1);
    expect(result.nfcReceipts).toHaveLength(1);
    expect(result.privacyReceipts).toEqual([expect.objectContaining({
      mintVisible: true,
      nfcVisible: false,
      publicCertifyIds: ["authenticity"],
      ownerOnlyCertifyIds: ["exhibition", "condition"],
    })]);
    expect(result.transferReceipts).toEqual([expect.objectContaining({
      previousOwnerRef: "OWNER-DEMO-GABRIEL",
      newOwnerRef: "OWNER-DEMO-COLLECTOR",
      atelierManagement: "inside_atelier",
      vouchersConsumed: 0,
    })]);
    expect(result.currentOwnerRef).toBe("OWNER-DEMO-COLLECTOR");
    expect(result.events).toEqual(expect.arrayContaining([
      "carga_obra.completed",
      "mint.completed",
      "certify.completed",
      "chip.completed",
      "privacy.completed",
      "transferencia.completed",
    ]));
  });

  it("requires an active account and explicit confirmation before simulated voucher credit", () => {
    const inactive = structuredClone(initialContext);
    inactive.flow = "vouchers";
    inactive.stepIndex = manualContract.flows.vouchers.steps.length - 1;
    inactive.world.voucherDraft.creditConfirmed = true;
    const inactiveActor = createActor(demoMachine, { input: inactive }).start();
    inactiveActor.send({ type: "COMPLETE_STEP" });
    expect(inactiveActor.getSnapshot().context.errorCode).toBe("account_required");

    const unconfirmed = structuredClone(inactive);
    unconfirmed.world.accountStatus = "active";
    unconfirmed.world.voucherDraft.creditConfirmed = false;
    const unconfirmedActor = createActor(demoMachine, { input: unconfirmed }).start();
    unconfirmedActor.send({ type: "COMPLETE_STEP" });
    expect(unconfirmedActor.getSnapshot().context.errorCode).toBe("voucher_confirmation_required");
    expect(unconfirmedActor.getSnapshot().context.world.voucherReceipts).toHaveLength(0);
  });

  it("credits the Starter Kit exactly once using the dated public Shop snapshot", () => {
    const context = structuredClone(initialContext);
    context.flow = "vouchers";
    context.stepIndex = manualContract.flows.vouchers.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.voucherDraft = { productId: "starter_kit", creditConfirmed: true };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.vouchers).toEqual({ mint: 3, certify: 4, nfc: 1 });
    expect(result.voucherReceipts).toEqual([expect.objectContaining({
      receiptId: "VOUCHER-DEMO-001",
      productId: "starter_kit",
      priceUsd: 20,
      priceVerifiedAt: "2026-07-14",
      credited: { mint: 1, certify: 2, nfc: 0 },
      resultingBalances: { mint: 3, certify: 4, nfc: 1 },
      sourceUrl: "https://tokenizart.com/es/shop/",
    })]);
    expect(result.events.filter((event) => event === "vouchers.completed")).toHaveLength(1);
  });

  it("credits an individual Chip voucher without changing Mint or Certify", () => {
    const context = structuredClone(initialContext);
    context.flow = "vouchers";
    context.stepIndex = manualContract.flows.vouchers.steps.length - 1;
    context.world.accountStatus = "active";
    context.world.voucherDraft = { productId: "nfc", creditConfirmed: true };
    const actor = createActor(demoMachine, { input: context }).start();
    actor.send({ type: "COMPLETE_STEP" });
    const result = actor.getSnapshot().context.world;

    expect(result.vouchers).toEqual({ mint: 2, certify: 2, nfc: 2 });
    expect(result.voucherReceipts[0]).toEqual(expect.objectContaining({ productId: "nfc", priceUsd: 10 }));
  });

  it("accepts only allowlisted deep-link context", () => {
    const linked = contextFromSearch("?flow=certify&step=certify.attach-evidence&lang=pt&scenario=first-artwork&fixture=painting-river-001");
    expect(linked.flow).toBe("certify");
    expect(manualContract.flows.certify.steps[linked.stepIndex].step_id).toBe("certify.attach-evidence");
    expect(linked.language).toBe("pt");
    expect(linked.fixtureId).toBe("painting-river-001");

    const blocked = contextFromSearch("?flow=admin&step=../../secret&lang=xx&scenario=owner-live&fixture=private-wallet");
    expect(blocked.flow).toBe("onboarding");
    expect(blocked.language).toBe("es");
    expect(blocked.scenarioId).toBe("first-artwork");
    expect(blocked.fixtureId).toBe("painting-river-001");
  });
});
