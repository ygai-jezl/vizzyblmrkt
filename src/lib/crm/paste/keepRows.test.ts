import { describe, expect, it } from "vitest";
import { planColumns, readKeepRows } from "./keep";
import { parseSheet, PASTE_LIMITS } from "./parse";

/**
 * What the rows become when several are about the same firm or person, and which list a column goes to:
 * nothing a row says is left out without the card saying so. Made-up firms and people only.
 */

function readList(text: string) {
  const parsed = parseSheet(text, { wide: true });
  if (!parsed.ok) throw new Error(parsed.error);
  const plan = planColumns(parsed.sheet, { person: [], company: [] }, { check: true });
  const read = readKeepRows(parsed.sheet, plan);
  const labelOf = (id: string) => plan.items.find((i) => i.id === id)!.label;
  return {
    plan,
    read,
    rows: read.rows.map((r) => ({ ...Object.fromEntries(Object.entries(r.cells).map(([id, v]) => [labelOf(id), v])), ...(r.kind === "company" ? { name: r.name } : { person: r.firstName }) })),
    repeated: read.left.filter((l) => l.reason === "repeated").map((l) => l.row),
  };
}

describe("a firm on several rows", () => {
  it("takes what a later row adds, unless it says something else, and lists the row when some of it isn't kept", () => {
    const adds = readList("Firm,Website,Sector,Notes\nHarbour Row,harbourrow.test,Home,\nHARBOUR ROW,harbourrow.test,home,Likes shops");
    expect(adds.rows).toEqual([{ name: "Harbour Row", Sector: "Home", Notes: "Likes shops" }]);
    expect(adds.repeated).toEqual([]);
    // One partner's email is never put beside another's name.
    const partners = readList("Firm,Website,Partner,Partner email\nHarbour Row,harbourrow.test,Alex Sample,\nHarbour Row,harbourrow.test,Robin Testerly,robin@harbourrow.test");
    expect(partners.rows).toEqual([{ name: "Harbour Row", Partner: "Alex Sample" }]);
    expect(partners.repeated).toEqual([3]);
    for (const [first, second] of [["Harbour Row", "Harbour Row LLP"], ["Harbour Row Inc.", "Harbour Row"]]) {
      const renamed = readList(`Firm,Website,Notes\n${first},harbourrow.test,\n${second},harbourrow.test,Likes shops`);
      expect(renamed.rows).toEqual([{ name: first, Notes: "Likes shops" }]);
      expect(renamed.repeated).toEqual([3]);
    }
  });

  it("takes what a second contact's row adds, whatever heading names the firm and however each row writes it", () => {
    for (const firm of ["Firm", "Investor", "Client"]) {
      for (const [who, second] of [["Name", "Harbour Row"], ["Contact Name", "Harbour Row"], ["Contact Name", "Harbour Row LLP"]]) {
        const { rows, repeated } = readList(`${firm},${who},Email,Website,Sectors,Cheque size\nHarbour Row,Jo Example,jo@harbourrow.test,harbourrow.test,Home,\n${second},Kim Sample,kim@harbourrow.test,harbourrow.test,,£250k`);
        expect(rows.find((r) => "name" in r), `${firm}, ${who}, ${second}`).toMatchObject({ name: "Harbour Row", Sectors: "Home", "Cheque size": "£250k" });
        expect(repeated).toEqual([]);
      }
    }
    // Another firm's name in a field of its own is still something else.
    for (const owner of ["Oak Lane", "Harbour Row Group"]) {
      const group = readList(`Firm,Website,Owner,Notes\nHarbour Row,harbourrow.test,${owner},\nHarbour Row,harbourrow.test,Mill Gate,Likes shops`);
      expect([group.rows, group.repeated]).toEqual([[{ name: "Harbour Row", Owner: owner }], [3]]);
    }
  });

  it("says who each contact works for, also where their own row writes the firm's name less like its address", () => {
    const { read } = readList("Investor,Contact Name,Email,Website\nHarbour Row Capital LLP,Jo Example,jo@harbourrowcapital.test,harbourrowcapital.test\nHarbour Row Capital,Kim Sample,kim@harbourrowcapital.test,harbourrowcapital.test");
    expect(read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Jo", "Harbour Row Capital LLP"], ["Kim", "Harbour Row Capital"]]);
  });

  it("doesn't say a contact works for the firm at their address when their own row has only their name as the client", () => {
    const { read } = readList("Client,First Name,Last Name,Email,Website,Terms\nCobble Deli,Jo,Example,jo@cobbledeli.test,cobbledeli.test,30 days\nKim Sample,Kim,Sample,kim@cobbledeli.test,cobbledeli.test,30 days");
    expect(read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Jo", "Cobble Deli"], ["Kim", null]]);
  });

  it("says who a contact works for from another of the firm's rows, when their own leaves it out", () => {
    const { read } = readList("Investor,Contact Name,Email,Website\n,Jo Example,jo@harbourrow.test,harbourrow.test\nHarbour Row,Kim Sample,kim@harbourrow.test,harbourrow.test");
    expect(read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Jo", "Harbour Row"], ["Kim", "Harbour Row"]]);
  });

  it("keeps what its first row says when a later one writes its name more like its address", () => {
    for (const [heading, first, later] of [["Supplier", "Fern Hill Nurseries", "Fern Hill"], ["Investor", "Fern Hill Partners LLP", "Fern Hill"], ["Name", "Fern Hill York", "Fern Hill"], ["Client", "The Fern Hill Group", "Fern Hill"]]) {
      const { rows } = readList(`${heading},Contact Name,Email,Website,Lead time,Terms\n${first},Jo Example,jo@fernhill.test,fernhill.test,2 weeks,30 days\n${later},Kim Sample,kim@fernhill.test,fernhill.test,,\nCobble Deli,Lee Tester,lee@cobbledeli.test,cobbledeli.test,3 days,Cash`);
      expect(rows.filter((r) => "name" in r), heading).toMatchObject([{ name: first, "Lead time": "2 weeks", Terms: "30 days" }, { name: "Cobble Deli" }]);
    }
    // Also where the address has more in it than the name, whichever way round they are.
    for (const [first, later, site] of [["Red Kite Ventures", "Red Kite", "redkitevc.test"], ["Hazel", "Hazel Ventures", "hazelventures.test"], ["Tansy", "Get Tansy", "gettansy.test"], ["Fern Hill Nurseries", "Fern Hill", "fernhillnursery.test"]]) {
      for (const heading of ["Investor", "Supplier", "Name"]) {
        const { rows, read } = readList(`${heading},Contact Name,Email,Website,HQ,Terms\n${first},Jo Example,jo@${site},${site},London,30 days\n${later},Kim Sample,kim@${site},${site},,\nCobble Deli,Lee Tester,lee@cobbledeli.test,cobbledeli.test,Leeds,Cash`);
        expect(rows.filter((r) => "name" in r), `${heading}, ${first}`).toMatchObject([{ name: first, HQ: "London", Terms: "30 days" }, { name: "Cobble Deli" }]);
        expect(read.rows.flatMap((r) => (r.kind === "person" ? [r.firmName] : [])), `${heading}, ${first}`).toEqual([first, later, "Cobble Deli"]);
      }
    }
  });

  it("keeps what its first row says when only a later one can name it", () => {
    const firm = (text: string) => {
      const { rows, read } = readList(text);
      return [rows.filter((r) => "name" in r)[0], read.rows.flatMap((r) => (r.kind === "person" ? [r.firmName] : []))];
    };
    // Its owner, then the firm's own row, whichever mailbox that has, or none.
    for (const [mail, own] of [["rose@quill.test", ""], ["rose@quill.test", "hello@quill.test"], ["rose@example.com", ""], ["hello@quill.test", ""], ["quill@quill.test", ""]]) {
      expect(firm(`Name,Email,Website,Sector\nRose Quill,${mail},quill.test,Ceramics\nQuill Ceramics,${own},quill.test,`), mail).toEqual([{ name: "Quill Ceramics", Sector: "Ceramics" }, own ? ["Quill Ceramics", "Quill Ceramics"] : ["Quill Ceramics"]]);
    }
    // Two of a family, the first with no Company on their row.
    for (const [names, rose, jo] of [["Name", "Rose Quill", "Jo Quill"], ["Name,First Name,Last Name", "Rose Quill,Rose,Quill", "Jo Quill,Jo,Quill"]]) {
      expect(firm(`${names},Email,Company,Website,Industry,Terms\n${rose},rose@quill.test,,quill.test,Ceramics,\n${jo},jo@quill.test,Quill Ceramics,quill.test,,30 days`), names).toEqual([{ name: "Quill Ceramics", Industry: "Ceramics", Terms: "30 days" }, ["Quill Ceramics", "Quill Ceramics"]]);
    }
    // A chain's branches, then its own name: the second gives nothing.
    expect(firm("Name,Phone,Website,Opening hours,Rooms\nTansy Leeds,0113 496 0001,tansyhotels.test,9 to 5,\nTansy York,01904 496 0002,tansyhotels.test,,20\nTansy Hotels,0113 496 0004,tansyhotels.test,,")).toEqual([{ name: "Tansy Hotels", "Opening hours": "9 to 5" }, ["Tansy Hotels", null, "Tansy Hotels"]]);
    // A name a little like the address, beside a job title and nobody's name, or on a list where few names are like theirs.
    expect(firm("Investor,Contact,Title,Email,Website,HQ\nRed Kite Ventures,Jo Example,Partner,jo@redkitevc.test,redkitevc.test,London\nRed Kite,Kim Sample,Partner,kim@redkitevc.test,redkitevc.test,")).toEqual([{ name: "Red Kite", Investor: "Red Kite Ventures", Contact: "Jo Example", HQ: "London" }, ["Red Kite", "Red Kite"]]);
    expect(firm("Investor,Website,HQ,Terms\nRed Kite Ventures,redkitevc.test,London,30 days\nRed Kite,redkitevc.test,,\nMoss Partners,alpha.test,Leeds,Cash\nSedge Partners,beta.test,York,Cash")).toEqual([{ name: "Red Kite", Investor: "Red Kite Ventures", HQ: "London", Terms: "30 days" }, []]);
    // Beside another heading that can name a firm, and where that is filled only lower down.
    expect(firm("Name,Brand,Website,Terms\nFern Hill Nurseries,Tansy,fernhill.test,30 days\nFern Hill,Tansy,fernhill.test,")).toEqual([{ name: "Fern Hill", Brand: "Tansy", Terms: "30 days" }, []]);
    expect(firm("Supplier,Company,Contact Name,Email,Website,Terms\nFern Hill,,Jo Example,jo@fernhillplants.test,fernhillplants.test,30 days\nFern Hill Nurseries,Fern Hill Nurseries Ltd,Kim Sample,kim@fernhillplants.test,fernhillplants.test,")).toEqual([{ name: "Fern Hill", Supplier: "Fern Hill", Terms: "30 days" }, ["Fern Hill", "Fern Hill Nurseries Ltd"]]);
    // Of two rows, the first that names it does, when that is as like the address as what Company says below.
    expect(firm("Supplier,Company,Contact Name,Email,Website,Terms\nFern Hill,,Jo Example,jo@fernhillplants.test,fernhillplants.test,30 days\nFern Hill,Slate Trading Ltd,Kim Sample,kim@fernhillplants.test,fernhillplants.test,\nFern Hill Trade,Fern Hill Trade Ltd,Lee Tester,lee@fernhillplants.test,fernhillplants.test,")[0]).toEqual({ name: "Fern Hill", Supplier: "Fern Hill", Terms: "30 days" });
    expect(firm("Supplier,Company,Contact Name,Email,Website,Terms\nRed Kite Ventures,,Jo Example,jo@redkitevc.test,redkitevc.test,30 days\nRed Kite Growth,Slate Trading Ltd,Kim Sample,kim@redkitevc.test,redkitevc.test,")[0]).toEqual({ name: "Red Kite Ventures", Supplier: "Red Kite Ventures", Terms: "30 days" });
    expect(firm("Company,Website,Terms\nSlate Trading Ltd,fernhill.test,30 days\nFern Hill,fernhill.test,Cash")[0]).toEqual({ name: "Slate Trading Ltd", Terms: "30 days" });
    // But its own row's is, when that is the web address: not a branch's or a fund's, filled only lower down.
    for (const [head, own, next] of [["Stockist,Store", "Fern Hill,", "Fern Hill,Fern Hill York"], ["Investor,Fund", "Fern Hill Partners,", "Fern Hill Partners,Fund II"], ["Investor,Fund", "Fern Hill Partners,", "Fern Hill Growth,Fern Hill Growth Fund II"]]) {
      const name = own!.replace(",", "");
      expect(firm(`${head},Contact Name,Email,Website,Terms\n${own},Jo Example,jo@fernhill.test,fernhill.test,30 days\n${next},Kim Sample,kim@fernhill.test,fernhill.test,Cash\nOak Lane,,Lee Tester,lee@oaklane.test,oaklane.test,Cash`), next).toMatchObject([{ name, Terms: "30 days" }, [name, next!.split(",")[1], "Oak Lane"]]);
    }
    // Nobody's own name is their firm's that way, where its Company is on another row.
    expect(firm("Name,Company,Phone,Website,Terms\nJo Example,,0113 496 0001,joexample.test,30 days\nKim Sample,Example Studio,0113 496 0002,joexample.test,")[0]).toEqual({ name: null, Terms: "30 days" });
    // Another fund's or branch's name is no nearer, so the firm has none; the nearest does, wherever it stands.
    expect(firm("Name,Contact Name,Email,Website,Cheque\nRed Kite Ventures,,hello@redkitevc.test,redkitevc.test,25000\nRed Kite Growth,Kim Sample,kim@redkitevc.test,redkitevc.test,5000000\nOak Lane,Lee Tester,lee@oaklane.test,oaklane.test,50000")).toEqual([{ name: null, Cheque: "25000" }, [null, "Red Kite Growth", "Oak Lane"]]);
    expect(firm("Name,Phone,Website,Opening hours\nTansy Leeds,0113 496 0001,tansyhotels.test,9 to 5\nTansy York,,tansyhotels.test,10 to 4\nTansy Hotels,,tansyhotels.test,\nFern Hill,,fernhill.test,9 to 6")[0]).toEqual({ name: "Tansy Hotels", "Opening hours": "9 to 5" });
    // With none that names it, the first row counts, though a later one is a little like the address, or a later contact's surname is.
    expect(firm("Investor,Website,Terms\nHazel Partners,redkitevc.test,30 days\nRed Kite Ventures,redkitevc.test,Cash\nMoss Partners,alpha.test,Cash\nSedge Partners,beta.test,Cash")[0]).toEqual({ name: null, Investor: "Hazel Partners", Terms: "30 days" });
    expect(firm("Name,Practice,Website,Beds\nJo Example,Quill Clinic,quill.test,12\nRose Quill,Quill Clinic,quill.test,")).toEqual([{ name: null, Practice: "Quill Clinic", Beds: "12" }, []]);
    // Of two later rows as near, the first does.
    expect(firm("Name,Email,Website,Terms\nRose Quill,hello@quill.test,quill.test,30 days\nQuill Ceramics,,quill.test,\nQuill Glass,,quill.test,")).toEqual([{ name: "Quill Ceramics", Terms: "30 days" }, ["Quill Ceramics"]]);
    // A campaign's client or a fund's person gives the name its own rows do, above or below.
    for (const [own, later] of [["Harbour Gate Ventures,,harbourgate.test,Seed", "Tay Birch,Harbour Gate Ventures,harbourgate.test,"], ["Tay Birch,Harbour Gate Ventures,harbourgate.test,Seed", "Harbour Gate Ventures,,harbourgate.test,"]]) {
      expect(firm(`Name,Investor,Website,Round\n${own}\n${later}\nOak Lane Capital,,oaklanecap.test,Growth\nJo Sample,Oak Lane Capital,oaklanecap.test,`)[0], own).toMatchObject({ name: "Harbour Gate Ventures", Round: "Seed" });
    }
    // Unless a row between has a nearer one.
    expect(firm("Name,Investor,Website,Round\nHarbour Gate Ventures,,harbourgate.test,Seed\nTay Birch,Harbour Gate,harbourgate.test,\nLee Tester,Harbour Gate Ventures,harbourgate.test,\nOak Lane Capital,,oaklanecap.test,Growth\nJo Sample,Oak Lane Capital,oaklanecap.test,")[0]).toMatchObject({ name: "Harbour Gate" });
    // Ltd or LLP after a name says nothing of it.
    expect(firm("Supplier,Website,Terms\nNorthern Star Ventures Ltd,nsv.test,30 days\nNorthern Star Ventures,nsv.test,Cash")).toEqual([{ name: "Northern Star Ventures Ltd", Supplier: "Northern Star Ventures Ltd", Terms: "30 days" }, []]);
  });

  it("takes what each contact's row adds when their Name is only theirs, however the row says so", () => {
    for (const [head, rose, jo] of [
      ["First Name,Last Name,Email", "Rose,Quill,hello@quill.test", "Jo,Quill,office@quill.test"],
      ["Email", "r.quill@quill.test", "j.quill@quill.test"],
      ["LinkedIn", "https://www.linkedin.com/in/rose-quill", "https://www.linkedin.com/in/jo-quill"],
    ]) {
      const { rows } = readList(`Name,${head},Company,Website,Sector,Terms\nRose Quill,${rose},Quill Ceramics,quill.test,Homeware,\nJo Quill,${jo},Quill Ceramics,quill.test,,30 days`);
      expect(rows.filter((r) => "name" in r), head).toEqual([{ name: "Quill Ceramics", Sector: "Homeware", Terms: "30 days" }]);
    }
    const doctors = readList("Name,First Name,Last Name,Email,Clinic,Company,Website,Beds,Terms\nDr Jo Example,Jo,Example,desk@oaklane.test,North,Oak Lane,oaklane.test,12,\nDr Kim Sample,Kim,Sample,rooms@oaklane.test,North,Oak Lane,oaklane.test,,30 days");
    expect(doctors.rows.filter((r) => "name" in r)).toEqual([{ name: "Oak Lane", Clinic: "North", Beds: "12", Terms: "30 days" }]);
    // With shared mailboxes nothing else says who they are, and neither name is like the address.
    const { rows } = readList("Name,Email,Company,Website,Sector,Terms\nJo Example,sales@quill.test,Quill Ceramics,quill.test,Homeware,\nKim Sample,office@quill.test,Quill Ceramics,quill.test,,30 days");
    expect(rows.filter((r) => "name" in r)).toEqual([{ name: "Quill Ceramics", Sector: "Homeware", Terms: "30 days" }]);
  });

  it("keeps what its first row says when that only names a contact or a campaign, under a heading that names no firm here", () => {
    const list = (head: string, first: string, next: string, last: string) => readList(`${head},Website,Terms,Notes\n${first},fernhill.test,30 days,\n${next},fernhill.test,,Pays late\n${last},oaklane.test,Cash,`);
    for (const [head, first, next, last, name] of [
      ["Supplier,Name,Phone", ",Sam Kiln,0113 496 0001", "Fern Hill,Ada Marsh,0113 496 0002", "Oak Lane,Lee Tester,0113 496 0003", "Fern Hill"],
      ["Supplier,Name,Phone", "TBC,Sam Kiln,0113 496 0001", "Fern Hill,Ada Marsh,0113 496 0002", "Oak Lane,Lee Tester,0113 496 0003", "Fern Hill"],
      ["Company,Name", ",Sam Kiln", "Fern Hill,Ada Marsh", "Oak Lane,Lee Tester", "Fern Hill"],
      ["Client,Name", ",Spring launch", "Fern Hill,Autumn push", "Oak Lane,Winter sale", "Fern Hill"],
      ["Client,Name", ",Spring launch", "Fern Hill,Fern Hill autumn push", "Oak Lane,Oak Lane winter sale", "Fern Hill"],
      ["Investor,Company,Email", "Sam Kiln,,sam@fernhill.test", "Ada Marsh,Fern Hill,ada@fernhill.test", "Lee Tester,Oak Lane,lee@oaklane.test", "Fern Hill"],
      // One that is nothing like the address names nobody's firm.
      ["Company,Name", ",Sam Kiln", "Slate Trading Ltd,Ada Marsh", "Oak Lane,Lee Tester", null],
      // Also where one contact or campaign there has a name like an address.
      ["Company,Name", ",Website refresh", "Fern Hill,Fern Hill SEO", "Oak Lane,Oak Lane rebrand", "Fern Hill"],
      ["Company,Name", ",Sam Kiln", "Fern Hill,Ada Marsh", "Oak Lane,Jo Oaklane", "Fern Hill"],
    ] as const) {
      const { rows, read } = list(head, first, next, last);
      const [firm] = rows.filter((r) => "name" in r);
      expect(firm, `${head}: ${next}`).toMatchObject({ name, Terms: "30 days" });
      expect(firm, `${head}: ${next}`).not.toHaveProperty("Notes");
      // Each contact is at the firm, whichever row names it.
      expect(new Set(read.rows.flatMap((r) => (r.kind === "person" && r.firm === "fernhill.test" ? [r.firmName] : []))).size, head).toBe(/Phone|Email/.test(head) ? 1 : 0);
    }
    const { read } = list("Supplier,Name,Phone", "Fern Hill,Ada Marsh,0113 496 0002", ",Sam Kiln,0113 496 0001", "Oak Lane,Lee Tester,0113 496 0003");
    expect(read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Ada", "Fern Hill"], ["Sam", "Fern Hill"], ["Lee", "Oak Lane"]]);
    // Also when it names another firm.
    const { rows } = readList("Name,Contact Name,Email,Website,Terms,Notes\nBlue Peak Fund,Kim Sample,kim@fernhill.test,fernhill.test,30 days,\nFern Hill,Ada Marsh,ada@fernhill.test,fernhill.test,,Pays late\nOak Lane,Lee Tester,lee@oaklane.test,oaklane.test,Cash,");
    expect(rows.filter((r) => "name" in r)[0]).toEqual({ name: "Fern Hill", Terms: "30 days" });
    // And when its Name has the firm's in it, or a word like for: a contact's, a project's or a campaign's.
    for (const [head, first, next] of [["Name,Contact Name", "Birchwood rebrand,Kim Sample", "Birchwood,Ada Marsh"], ["Name,Title", "Signs for spring,Owner", "Birchwood,Buyer"], ["Name,Email", "Jo Birchwood,jo@birchwood.test", "Birchwood,hello@birchwood.test"]] as const) {
      const { rows } = readList(`${head},Website,Terms,Notes\n${first},birchwood.test,30 days,\n${next},birchwood.test,,Pays late\nOak Lane,${head.endsWith("Email") ? "hello@oaklane.test" : ""},oaklane.test,Cash,`);
      expect(rows.filter((r) => "name" in r)[0], first).toMatchObject({ Terms: "30 days" });
    }
  });

  it("isn't counted as having no name when a later row gives it one", () => {
    const { read } = readList("Name,Brand,Website,Terms\nHazel York,Tansy,hazelventures.test,30 days\nHazel Ventures,Tansy,hazelventures.test,");
    expect(read.rows.map((r) => (r.kind === "company" ? [r.name, !!r.nameLeft] : null))).toEqual([["Hazel Ventures", false]]);
  });

  it("isn't named after a thing that is nothing like its address, by a row that gives it nothing else", () => {
    const { rows } = readList("Name,Email,Website,Terms\nRose Quill,hello@quill.test,quill.test,30 days\nWinter Fair,,quill.test,\nOak Lane,,oaklane.test,Cash\nFern Hill,,fernhill.test,Cash\nElm Yard,,elmyard.test,Cash\nHarbour Row,,harbourrow.test,Cash");
    expect(rows.filter((r) => "name" in r)[0]).toEqual({ name: null, Terms: "30 days" });
  });

  it("goes by a Name under which a firm has a phone or a mailbox, and never by one that is only its contact's", () => {
    // A venue's own phone is on its row, and each row is another branch.
    const venues = readList("Name,Phone,Website,Opening hours,Notes\nOak Lane Leeds,0113 496 0001,oaklane.test,9 to 5,\nOak Lane York,01904 496 0002,oaklane.test,,Closed until March\nFern Hill,0113 496 0003,fernhill.test,,Pays on time");
    expect(venues.rows.filter((r) => "name" in r)).toEqual([{ name: "Oak Lane Leeds", "Opening hours": "9 to 5" }, { name: "Fern Hill", Notes: "Pays on time" }]);
    // Also where the address has more in it, so that it could be somebody's name as well.
    const cafes = readList("Name,Phone,Website,Opening hours,Notes\nOak Lane Leeds,0113 496 0001,oaklanecafe.test,9 to 5,\nOak Lane York,01904 496 0002,oaklanecafe.test,,Closed until March\nFern Hill,0113 496 0003,fernhill.test,,Pays on time");
    expect(cafes.rows.filter((r) => "name" in r)).toEqual([{ name: null, "Opening hours": "9 to 5" }, { name: "Fern Hill", Notes: "Pays on time" }]);
    const funds = readList("Name,Email,Website,Fund size,Vintage\nHazel Fund I,fund1@hazelventures.test,hazelventures.test,£20m,\nHazel Fund II,fund2@hazelventures.test,hazelventures.test,,2026\nOak Lane,hello@oaklane.test,oaklane.test,£10m,2022");
    expect(funds.rows.filter((r) => "name" in r)).toEqual([{ name: null, "Fund size": "£20m" }, { name: "Oak Lane", "Fund size": "£10m", Vintage: "2022" }]);
    // Beside a First Name, a Name is the contact's, on a row with no Company too.
    for (const first of ["Harbour Row", ""]) {
      const { rows } = readList(`Name,First Name,Last Name,Email,Company,Website,Sector,Cheque\nJo Example,Jo,Example,jo@harbourrow.test,${first},harbourrow.test,Food,\nKim Sample,Kim,,kim@harbourrow.test,Harbour Row,harbourrow.test,,250k`);
      expect(rows.filter((r) => "name" in r)).toEqual([{ name: "Harbour Row", Sector: "Food", Cheque: "250k" }]);
    }
    // A firm called after its owner is still two places, and the second brings a contact, so it isn't listed.
    const places = readList("Firm,First Name,Email,Website,Terms,Rooms\nJo Example Leeds,Jo,leeds@joexample.test,joexample.test,30 days,\nJo Example York,Jo,york@joexample.test,joexample.test,,12");
    expect([places.rows.filter((r) => "name" in r), places.repeated]).toEqual([[{ name: "Jo Example Leeds", Terms: "30 days" }], []]);
  });

  it("never puts together two funds, two branches or two campaigns at one web address", () => {
    const funds = readList("Fund,Website,Fund size,Vintage\nHarbour Row Fund I,harbourrow.test,£20m,\nHarbour Row Fund II,harbourrow.test,,2026\nOak Lane Ventures,oaklane.test,£50m,2024");
    expect(funds.rows).toEqual([{ name: "Harbour Row Fund I", "Fund size": "£20m" }, { name: "Oak Lane Ventures", "Fund size": "£50m", Vintage: "2024" }]);
    expect(funds.repeated).toEqual([3]);
    for (const heading of ["Fund", "Firm", "Name", "Investor"]) {
      for (const next of ["Harbour Row Fund II", "Harbour Row Fund Two LP", "Harbour Row Growth", "The Mill Hotel"]) {
        const { rows, repeated } = readList(`${heading},Website,Fund size,Vintage\nHarbour Row,harbourrow.test,£20m,\n${next},harbourrow.test,,2026\nOak Lane,oaklane.test,,`);
        expect([rows[0], repeated], `${heading}, ${next}`).toMatchObject([{ name: "Harbour Row", "Fund size": "£20m" }, [3]]);
        expect(rows[0], `${heading}, ${next}`).not.toHaveProperty("Vintage");
      }
    }
    // A Fund beside the Firm is kept nowhere, and says which one it is all the same.
    const both = readList("Firm,Fund,Website,Fund size,Vintage\nHarbour Row,Fund I,harbourrow.test,£20m,\nHarbour Row,Fund II,harbourrow.test,,2026");
    expect([both.rows, both.repeated]).toEqual([[{ name: "Harbour Row", "Fund size": "£20m" }], [3]]);
    // N/A is no fund.
    expect(readList("Firm,Fund,Website,Fund size,Vintage\nHarbour Row,N/A,harbourrow.test,£20m,\nHarbour Row,Fund II,harbourrow.test,,2026").rows).toEqual([{ name: "Harbour Row", "Fund size": "£20m", Vintage: "2026" }]);
    // A row that isn't taken doesn't say which fund the firm is, and one that is does.
    const third = (cheque: string) => readList(`Firm,Fund,Website,Cheque,Vintage\nHarbour Row,,harbourrow.test,20,\nHarbour Row,Fund II,harbourrow.test,${cheque},\nHarbour Row,Fund I,harbourrow.test,,2024`).rows;
    expect([third("40"), third("20")]).toEqual([[{ name: "Harbour Row", Cheque: "20", Vintage: "2024" }], [{ name: "Harbour Row", Cheque: "20" }]]);
    // What a column of its own calls each is no way to write the firm's name.
    for (const heading of ["Project", "Branch", "Vehicle"]) {
      const work = readList(`Client,${heading},Website,Budget,Due\nHarbour Row,Harbour Row Leeds,harbourrow.test,,2026-03-01\nHarbour Row,Harbour Row York,harbourrow.test,4000,`);
      expect([work.rows, work.repeated], heading).toEqual([[{ name: "Harbour Row", [heading]: "Harbour Row Leeds", Due: "2026-03-01" }], [3]]);
    }
    const shops = readList("Shop,Website,Manager,Opening hours\nOak Lane Leeds,oaklane.test,,9 to 5\nOak Lane York,oaklane.test,Jo Example,");
    expect(shops.rows).toEqual([{ name: "Oak Lane Leeds", "Opening hours": "9 to 5" }]);
    expect(shops.repeated).toEqual([3]);
    for (const [head, who] of [["", ""], ["Contact Name,Email,", "Jo Example,jo@harbourrow.test,"]]) {
      const work = readList(`Name,Client,Website,${head}Budget,Launch date\nSpring launch,Harbour Row,harbourrow.test,${who}£4000,\nAutumn push,Harbour Row,harbourrow.test,${who},2027-09-01`);
      expect(work.rows.filter((r) => "name" in r)).toEqual([{ name: "Harbour Row", Budget: "£4000" }]);
      expect(work.repeated).toEqual([3]);
    }
    // Also where a mailbox for each campaign is all there is of who runs it.
    const mailboxes = readList("Name,Client,Website,Email,Budget,Launch date\nSpring launch,Harbour Row,harbourrow.test,hello@harbourrow.test,£4000,\nAutumn push,Harbour Row,harbourrow.test,deals@harbourrow.test,,2027-09-01");
    expect(mailboxes.rows.filter((r) => "name" in r)).toEqual([{ name: "Harbour Row", Budget: "£4000" }]);
  });

  it("never puts two together that are named under two headings, unless another heading says they are one", () => {
    const { rows, repeated } = readList("Investor,Fund,Website,Cheque,Notes\nRed Kite Ventures,,redkite.test,25000,\n,Red Kite Growth Fund II,redkite.test,,Only Series B\nOak Lane,,oaklane.test,50000,");
    expect([rows[0], repeated]).toEqual([{ name: "Red Kite Ventures", Cheque: "25000" }, [3]]);
    for (const [head, first, next] of [["Stockist,Store", "Fern Hill,", ",Fern Hill York"], ["Company,Name", "Fern Hill,", ",Fern Hill York"]]) {
      const shops = readList(`${head},Website,Terms,Hours\n${first},fernhill.test,30 days,\n${next},fernhill.test,,10 to 4\nOak Lane,,oaklane.test,Cash,`);
      expect([shops.rows[0], shops.repeated], head).toEqual([{ name: "Fern Hill", Terms: "30 days" }, [3]]);
    }
    // Also where neither is the web address, so the first names it, or neither does when that is a Name.
    for (const [head, first, next, name] of [["Investor,Fund", "Red Kite Ventures,", ",Red Kite Growth Fund II", "Red Kite Ventures"], ["Name,Company", "Red Kite Shop,", ",Red Kite York"], ["Company,Name", ",Red Kite Shop", "Red Kite York,"]]) {
      const vc = readList(`${head},Contact Name,Email,Website,Terms,Hours\n${first},Jo Example,jo@redkitevc.test,redkitevc.test,30 days,\n${next},Kim Sample,kim@redkitevc.test,redkitevc.test,,10 to 4\nOak Lane,,Lee Tester,lee@oaklane.test,oaklane.test,Cash,`);
      expect(vc.rows.find((r) => "name" in r), head).toMatchObject({ name: name ?? null, Terms: "30 days" });
      expect(vc.rows.find((r) => "name" in r), head).not.toHaveProperty("Hours");
    }
    // And where neither is like the address at all, also when few on the list are.
    for (const more of ["Red Kite,,redkite.test,Cash,\n,Quill,quill.test,Cash,", "Pine Partners,,qx7.test,Cash,\n,Elder Angels,qx8.test,Cash,"]) {
      const unlike = readList(`Investor,Angel Group,Website,Terms,Hours\nMoss Partners,,qx9.test,30 days,\n,Sedge Angels,qx9.test,,10 to 4\nOak Lane,,oaklane.test,Cash,\n,Fern Hill,fernhill.test,Cash,\n${more}`);
      expect(unlike.rows[0], more).toMatchObject({ Terms: "30 days" });
      expect(unlike.rows[0], more).not.toHaveProperty("Hours");
    }
    // The firm is called what its own row says when a later one names it that, though one between them is about another fund or branch.
    for (const [head, own, other] of [["Name,Fund", "Red Kite", "Red Kite Growth"], ["Name,Company", "Fern Hill Ltd", "Fern Hill Leeds"], ["Name,Fund", "Harbour Gate Ventures", "Harbour Gate Growth"]] as const) {
      const site = `${own.toLowerCase().replace(/ (ltd|ventures)$/, "").replace(" ", "")}.test`;
      for (const rows of [[`Jo Example,${other}`, `Kim Sample,${own}`], [`Kim Sample,${own}`, `Jo Example,${other}`]]) {
        expect(readList(`${head},Website,Notes\n${own},,${site},Seed fund\n${rows.map((r) => `${r},${site},Partner`).join("\n")}`).rows, own).toEqual([{ name: own, Notes: "Seed fund" }]);
      }
    }
    // A project for a client isn't what the person on its row is called, and says nothing of the client.
    const work = readList("Name,Client,Website,Email,Budget\nWebsite for Quiet Club,Quiet Club,qx9.test,jo@qx9.test,5000\nSEO for Quiet Club,Quiet Club,qx9.test,,200\nMenu for Oak Lane,Oak Lane,getoaklane.test,lee@getoaklane.test,90\nSigns for Elm Yard,Elm Yard,elmyard.test,,70\nFlyer for Fern Hill,Fern Hill,fernhill.test,,40");
    expect(work.rows.filter((r) => "name" in r)).toMatchObject([{ name: "Quiet Club", Budget: "5000" }, { name: "Oak Lane", Budget: "90" }, { name: "Elm Yard", Budget: "70" }, { name: "Fern Hill", Budget: "40" }]);
    // Nobody is said to work at the first for a row about the second. And a contact's name says nothing of the firm.
    const york = readList("Company,Name,Contact Name,Email,Website,Terms,Hours\nFern Hill,,Kim Sample,kim@fernhill.test,fernhill.test,30 days,\n,Fern Hill York,Jo Example,jo@fernhill.test,fernhill.test,,10 to 4\n,Oak Lane,Lee Tester,lee@oaklane.test,oaklane.test,Cash,");
    expect(york.read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Kim", "Fern Hill"], ["Jo", null], ["Lee", "Oak Lane"]]);
    expect(readList("Company,Name,Website,Terms,Notes\nFern Hill,,fernhill.test,30 days,\n,Ada Marsh,fernhill.test,,Pays late").rows).toEqual([{ name: "Fern Hill", Terms: "30 days", Notes: "Pays late" }]);
    // One supplier on both rows, whatever its company is called, and one written with Ltd.
    const one = readList("Supplier,Company,Website,Terms,Hours\nFern Hill,Slate Trading,fernhill.test,30 days,\nFern Hill,,fernhill.test,,10 to 4");
    expect(one.rows[0]).toMatchObject({ name: "Slate Trading", Terms: "30 days", Hours: "10 to 4" });
    const paper = readList("Supplier,Company,Website,Terms,Hours\nFern Hill,,fernhill.test,30 days,\n,Fern Hill Ltd,fernhill.test,,10 to 4\nOak Lane,,oaklane.test,Cash,");
    expect(paper.rows[0]).toMatchObject({ name: "Fern Hill", Terms: "30 days", Hours: "10 to 4" });
  });

  it("never puts two together because someone there shares a word with their name", () => {
    for (const [head, first, next, name] of [
      ["Name,First Name,Last Name,Email", "Marsh Capital Fund I,Kim,Sample,kim@marsh.test", "Marsh Capital Fund II,Alex,Marsh,alex@marsh.test", "Marsh Capital Fund I"],
      ["Name,First Name,Last Name,Email", "Marsh Capital Fund I,Alex,Marsh,alex@marsh.test", "Marsh Capital Fund II,Kim,Sample,kim@marsh.test", "Marsh Capital Fund I"],
      ["Name,Contact Name,LinkedIn", "Marsh Ceramics,Alex Marsh,linkedin.com/in/alex-marsh", "Marsh Glass,Kim Sample,linkedin.com/in/kim-sample", "Marsh Ceramics"],
      ["Name,Contact Name,Email", "Marsh Capital,Alex Marsh,alex.marsh@marsh.test", "Marsh Growth,Kim Sample,kim@marsh.test", "Marsh Capital"],
      // A sole trader's own name, and a branch's.
      ["Name,Contact Name,Email", "Marsh,Marsh,hello@marsh.test", "Marsh York,Kim Sample,kim@marsh.test", "Marsh"],
    ] as const) {
      const { rows } = readList(`${head},Website,Terms,Notes\n${first},marsh.test,30 days,\n${next},marsh.test,,Pays late`);
      const [firm] = rows.filter((r) => "name" in r);
      expect([firm!.name, "Terms" in firm! && "Notes" in firm!], `${head}: ${first}`).toEqual([name, false]);
    }
  });

  it("keeps what its first row says and goes by a later row's name, when the first calls it something nothing like its address", () => {
    const { rows, repeated, read } = readList("Name,Contact Name,Email,Website,Country,Notes\nThe Mill Hotel,,,oaklane.test,Spain,Closed for winter\nThe Mill Hotel,Kim Sample,kim@oaklane.test,oaklane.test,,\nOak Lane,Jo Example,jo@oaklane.test,oaklane.test,,Open all year\nQuill,,,quill.test,Kenya,");
    expect(rows.filter((r) => "name" in r)).toEqual([{ name: "Oak Lane", Country: "Spain", Notes: "Closed for winter" }, { name: "Quill", Country: "Kenya" }]);
    // Oak Lane's own row brings Jo, so it isn't listed.
    expect(repeated).toEqual([]);
    expect(read.rows.flatMap((r) => (r.kind === "person" ? [[r.firstName, r.firmName]] : []))).toEqual([["Kim", "Oak Lane"], ["Jo", "Oak Lane"]]);
    // With no name that is surely the firm's, it is the first row's, and has none.
    const unsure = readList("Name,Website,Rooms,Terms\nThe Mill Hotel,northgroup.test,40,\nOak Barn,northgroup.test,,30 days");
    expect([unsure.rows, unsure.repeated]).toEqual([[{ name: null, Rooms: "40" }], [3]]);
  });

  it("takes only its name from a later row, which is no repeat", () => {
    const { rows, repeated } = readList("Firm,Website\n,harbourrow.test\nHarbour Row,harbourrow.test\nHarbour Row,harbourrow.test");
    expect(rows).toEqual([{ name: "Harbour Row" }]);
    expect(repeated).toEqual([4]);
    // Unless the rest of what it says isn't kept.
    const other = readList("Firm,Website,Sector\n,harbourrow.test,Home\nHarbour Row,harbourrow.test,Garden");
    expect(other.rows).toEqual([{ name: "Harbour Row", Sector: "Home" }]);
    expect(other.repeated).toEqual([3]);
  });

  it("counts two columns that disagree only on a row whose value is kept", () => {
    const { rows, plan } = readList("Firm,Website,Sector,Sectors\nHarbour Row,harbourrow.test,Home,Food\nHarbour Row,harbourrow.test,Garden,Pets\nOak Lane,oaklane.test,,\nOak Lane,oaklane.test,Home,Pets");
    expect(rows).toEqual([{ name: "Harbour Row", Sector: "Home" }, { name: "Oak Lane", Sector: "Home" }]);
    expect(plan.items[0]!.conflicts).toBe(2);
    // The second row is taken for its Notes alone.
    const notes = readList("Firm,Website,Sector,Sectors,Notes\nHarbour Row,harbourrow.test,Home,Home,\nHarbour Row,harbourrow.test,Home,Pets,Likes shops");
    expect(notes.rows).toEqual([{ name: "Harbour Row", Sector: "Home", Notes: "Likes shops" }]);
    expect(notes.plan.items[0]!.conflicts ?? 0).toBe(0);
  });

  it("says a value was too long on any row it would have come from, and not where an earlier one is kept", () => {
    const list = (first: string, second: string) => readList(`Firm,Website,Notes,Sector\nHarbour Row,harbourrow.test,${first},\nHarbour Row,harbourrow.test,${second},Home`);
    const long = "x".repeat(PASTE_LIMITS.cellChars + 1);
    expect(list(long, "").read.cut).toBe(true);
    expect(list("", long).read.cut).toBe(true);
    expect(list("", long).rows).toEqual([{ name: "Harbour Row", Sector: "Home" }]);
    expect(list("Short", long).read.cut).toBe(false);
    expect(list("Short", "").read.cut).toBe(false);
  });
});

describe("a person on several rows", () => {
  it("is one person, whose later rows fill what the first left empty: a name, a phone, a LinkedIn, a firm and what a column says", () => {
    const { read, repeated } = readList("Email,First Name,Last Name,Phone,LinkedIn,Title,Firm,Website\njo@example.com,,,N/A,,,,\njo@example.com,Jo,Example,+44 7700 900123,linkedin.com/in/jo-example,Partner,Harbour Row,harbourrow.test\njo@example.com,Jo,,,,Partner,,harbourrow.test");
    expect(read.rows).toMatchObject([
      { row: 2, kind: "person", key: "jo@example.com", phone: "+44 7700 900123", linkedin: "https://www.linkedin.com/in/jo-example", firstName: "Jo", lastName: "Example", firm: "harbourrow.test", firmName: "Harbour Row", cells: { c0: "Partner" } },
      { row: 3, kind: "company", domain: "harbourrow.test", name: "Harbour Row" },
    ]);
    // The third says nothing new.
    expect(repeated).toEqual([4]);
  });

  it("takes the name of a firm with no web address from a later row, and nothing from one that names another", () => {
    for (const [first, second, firm, cells] of [["", "Harbour Row", "Harbour Row", 1], ["Oak Lane", "Harbour Row", "Oak Lane", 0]] as const) {
      const { read } = readList(`Name,Email,Firm,City\nJo Example,jo@example.com,${first},\nJo Example,jo@example.com,${second},Leeds`);
      expect(read.rows.map((r) => [r.kind === "person" && r.firmName, Object.keys(r.cells).length])).toEqual([[firm, cells]]);
    }
  });

  it("fills nothing from a row that says something else: another's name at a shared mailbox, or another firm", () => {
    const first = "hello@harbourrow.test,Jo,,,harbourrow.test";
    const filled = (row: string) => {
      const { read, repeated } = readList(`Email,First Name,Last Name,Title,Website\n${first}\n${row}`);
      const jo = read.rows.find((r) => r.kind === "person")!;
      return [jo.kind === "person" && jo.lastName, Object.values(jo.cells), repeated];
    };
    expect(filled("hello@harbourrow.test,Jo,Example,Partner,harbourrow.test")).toEqual(["Example", ["Partner"], []]);
    expect(filled("hello@harbourrow.test,Kim,Sample,Partner,harbourrow.test")).toEqual([null, [], [3]]);
    // Nor is what that row says about the firm sure to be about theirs.
    const shared = readList("Email,First Name,Website,Terms,Budget\nhello@harbourrow.test,Jo,harbourrow.test,30 days,\nhello@harbourrow.test,Kim,harbourrow.test,,£4000");
    expect([shared.rows, shared.repeated]).toEqual([[{ person: "Jo" }, { name: null, Terms: "30 days" }], [3]]);
    // Their other firm is one of its own, as before.
    expect(filled("hello@harbourrow.test,Jo,Example,Partner,oaklane.test")).toEqual([null, [], []]);
  });

  it("fills nothing from a row that can be a colleague's at the same mailbox, as it says something else in some column", () => {
    // Contact is the firm's here, as today, so only it says that the second row is Bo's. Under Name, the firm's own name is on both.
    const shared = (second: string, heading = "Contact", firm = "Company") => readList(`${firm},Website,${heading},Email,Phone,Title\nOak Lane,oaklane.test,Ada Marsh,info@oaklane.test,,\nOak Lane,oaklane.test,${second}`);
    for (const firm of ["Company", "Name", "Investor"]) {
      for (const heading of ["Contact", "Partner", "Contact Name"]) {
        const { read, repeated } = shared("Bo Quill,info@oaklane.test,+44 7700 900123,Accounts", heading, firm);
        expect([read.rows[0], repeated], `${firm}, ${heading}`).toMatchObject([{ kind: "person", phone: null, cells: {} }, [3]]);
      }
    }
    // Ada's own second row, and one that names nobody, still fill.
    for (const who of ["Ada Marsh", ""]) expect(shared(`${who},info@oaklane.test,+44 7700 900123,Accounts`).read.rows[0]).toMatchObject({ phone: "+44 7700 900123" });
    // And what the second row says counts for the third.
    const three = readList("Company,Website,Contact,Email,Phone,Title\nOak Lane,oaklane.test,,info@oaklane.test,,\nOak Lane,oaklane.test,Ada Marsh,info@oaklane.test,+44 7700 900123,\nOak Lane,oaklane.test,Bo Quill,info@oaklane.test,,Accounts");
    expect([three.rows[0], three.repeated]).toEqual([{ person: null }, [4]]);
  });

  it("says a value was too long on any of their rows it would have come from, and counts two columns that disagree only where one is kept", () => {
    const long = "x".repeat(PASTE_LIMITS.cellChars + 1);
    const cut = (first: string, second: string) => readList(`Email,Notes,Role\njo@example.com,${first},\njo@example.com,${second},Buyer`).read.cut;
    expect([cut(long, ""), cut("", long), cut("Short", long), cut("Short", "")]).toEqual([true, true, false, false]);
    const { rows, plan } = readList("Email,Sector,Sectors\njo@example.com,,\njo@example.com,Home,Food\njo@example.com,Garden,Pets");
    expect([rows, plan.items[0]!.conflicts]).toEqual([[{ person: null, Sector: "Home" }], 1]);
  });

  it("lists a later row when some of it isn't kept, and not one with nothing of its own but the firm's name", () => {
    const { rows, repeated } = readList("Email,First Name,Title,Firm,Website\njo@harbourrow.test,,,,harbourrow.test\njo@harbourrow.test,Jo,Partner,Harbour Row,harbourrow.test");
    expect(rows).toEqual([{ person: "Jo", Title: "Partner" }, { name: "Harbour Row" }]);
    expect(repeated).toEqual([]);
    const later = (says: string) => readList(`Email,First Name,Title,Firm,Website\njo@harbourrow.test,Jo,Partner,,harbourrow.test\njo@harbourrow.test,${says},Harbour Row,harbourrow.test`).repeated;
    expect(later("Jo,Partner")).toEqual([]);
    expect(later(",")).toEqual([]);
    // One that says anything else about them is: their name, or what a column says.
    expect(later("Joanna,Partner")).toEqual([3]);
    expect(later("Jo,Adviser")).toEqual([3]);
    // Or another fund at their firm, and then nothing on it is kept, as today.
    const fund = readList("Email,First Name,Phone,Firm,Fund,Website,Vintage\njo@harbourrow.test,Jo,,Harbour Row,Fund I,harbourrow.test,2024\njo@harbourrow.test,Jo,+44 7700 900123,Harbour Row,Fund II,harbourrow.test,2026");
    expect([fund.read.rows[0], fund.repeated]).toMatchObject([{ phone: null }, [3]]);
  });

  it("is no repeat when their later row brings another firm, as before", () => {
    const { rows, repeated } = readList("Email,First Name,Title,Firm,Website\njo@example.com,Jo,Partner,Harbour Row,harbourrow.test\njo@example.com,Jo,Adviser,Oak Lane,oaklane.test");
    expect(rows).toEqual([{ person: "Jo", Title: "Partner" }, { name: "Harbour Row" }, { name: "Oak Lane" }]);
    expect(repeated).toEqual([]);
  });
});

describe("a dash, N/A or TBC where a way to reach someone goes", () => {
  it.each(["-", "\u2014", "n/a", "None", "TBC"])("is none, so the row keeps its firm: %s", (none) => {
    const { rows, read } = readList(`Firm,Website,Name,Email,Phone,Sector\nHarbour Row,harbourrow.test,Jo Example,${none},${none},Home\nOak Lane,oaklane.test,Kim Sample,${none},+44 7700 900123,Food`);
    expect(read.left).toEqual([]);
    expect(rows).toEqual([{ name: "Harbour Row", Sector: "Home" }, { person: "Kim" }, { name: "Oak Lane", Sector: "Food" }]);
  });

  it("is none in the first of two columns, where the second has one", () => {
    const { rows, read } = readList("Firm,Website,Domain,Email,Work Email,Name\nHarbour Row,-,harbourrow.test,N/A,jo@harbourrow.test,Jo Example");
    expect(read.left).toEqual([]);
    expect(rows).toEqual([{ person: "Jo" }, { name: "Harbour Row" }]);
  });

  it("still leaves out a row with an email that can't be read, or with nothing to reach anyone by", () => {
    const { rows, read } = readList("Firm,Website,Name,Email\nHarbour Row,harbourrow.test,Jo Example,jo at harbourrow\nOak Lane,-,Kim Sample,-");
    expect(rows).toEqual([]);
    expect(read.left).toEqual([{ row: 2, reason: "bad_email" }, { row: 3, reason: "no_contact" }]);
  });
});

describe("a row that is left out", () => {
  it("is no firm on the list, so on a list of people a column stays with them", () => {
    const { plan, rows } = readList("First Name,Email,Website,Sector\nJo,jo at example,harbourrow.test,Home\nKim,kim@example.com,,Food");
    expect(plan.items.map((i) => [i.label, i.object])).toEqual([["Sector", "person"]]);
    expect(rows).toEqual([{ person: "Kim", Sector: "Food" }]);
  });

  it("is nobody to reach either, so a firm's city makes no field on People", () => {
    const { plan, rows } = readList("Firm,Website,Email,City,Country\nHarbour Row,harbourrow.test,,Leeds,UK\nOak Lane,oaklane.test,jo at oaklane,York,UK");
    expect(plan.items.map((i) => [i.label, i.object, i.rows])).toEqual([["City", "company", undefined], ["Country", "company", undefined]]);
    expect(rows).toEqual([{ name: "Harbour Row", City: "Leeds", Country: "UK" }]);
  });
});

describe("which list a column goes to", () => {
  it("counts a person's column on every row of a list with no firms, as before, and on theirs when firms have rows of their own", () => {
    const filled = (text: string) => readList(text).plan.items.map((i) => [i.label, i.filled]);
    expect(filled("First Name,Email,Title\nJo,jo@example.com,Partner\nKim,,Principal")).toEqual([["Title", 2]]);
    expect(filled("First Name,Email,Website,Title\nJo,jo@example.com,,Partner\nKim,,harbourrow.test,Principal")).toEqual([["Title", 1]]);
  });

  it("says when a person's column has values and nobody to keep them, also when they can't be shown", () => {
    const nobody = (rows: string[]) => readList(["Investor,Website,Title", ...rows].join("\n")).plan.items.map((i) => [i.filled, i.nobody, i.example]);
    expect(nobody(["Harbour Row,harbourrow.test,Partner", "Oak Lane,oaklane.test,"])).toEqual([[0, true, "Partner"]]);
    // An example is never an address.
    expect(nobody(["Harbour Row,harbourrow.test,Partner @ Harbour Row", "Oak Lane,oaklane.test,Principal @ Oak Lane"])).toEqual([[0, true, null]]);
    expect(nobody(["Harbour Row,harbourrow.test,", "Oak Lane,oaklane.test,"])).toEqual([[0, undefined, null]]);
    // Somebody keeps it; and a firm's place on a row that is left out isn't about a person.
    const said = (text: string) => readList(text).plan.items.map((i) => [i.headers, i.filled, i.nobody]);
    expect(said("Investor,Website,Email,Title\nHarbour Row,harbourrow.test,jo@harbourrow.test,Partner")).toEqual([[["Title"], 1, undefined]]);
    expect(said("Firm,Website,City,Country\nHarbour Row,harbourrow.test,Leeds,\nOak Lane,,,United Kingdom")).toEqual([[["City"], 1, undefined], [["Country"], 0, undefined]]);
  });

  it("goes by the web addresses that can be read, not by there being a column for them", () => {
    const { plan, rows } = readList("First Name,Email,Website,Sector\nJo,jo@example.com,n/a,Home\nKim,kim@example.com,none yet,Food");
    expect(plan.items.map((i) => [i.label, i.object])).toEqual([["Sector", "person"]]);
    expect(rows).toEqual([{ person: "Jo", Sector: "Home" }, { person: "Kim", Sector: "Food" }]);
    expect(readList("First Name,Email,Website,Sector\nJo,jo@example.com,n/a,Home\nKim,kim@example.com,oaklane.test,Food").plan.items.map((i) => i.object)).toEqual(["company"]);
  });

  it("starts what it says about a firm unread by Vizzy when any row names someone, whether or not anyone can reach them", () => {
    const reads = (text: string) => readList(text).plan.items.map((i) => i.vizzyReads);
    expect(reads("Firm,Website,Sector\nHarbour Row,harbourrow.test,Home")).toEqual([true]);
    expect(reads("Firm,First Name,Email,Website,Sector\nHarbour Row,,,harbourrow.test,Home")).toEqual([true]);
    expect(reads("Firm,First Name,Website,Sector\nHarbour Row,,harbourrow.test,Home\nOak Lane,Jo,oaklane.test,Food")).toEqual([false]);
    expect(reads("Firm,Phone,Website,Sector\nHarbour Row,+44 7700 900123,harbourrow.test,Home")).toEqual([false]);
    expect(reads("Name,Website,Sector\nJo Example,harbourrow.test,Home")).toEqual([false]);
  });
});
