import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Row,
  Section,
  Tailwind,
  Text,
  pixelBasedPreset,
  render,
  toPlainText,
} from "react-email";

export const waitlistConfirmationSubject =
  "Confirm your email for the AgentCaller waitlist";

type WaitlistConfirmationProps = {
  confirmUrl: string;
  siteUrl: string;
};

// Email clients cannot read the site's CSS variables, so the landing-page
// palette from globals.css is repeated here.
const colors = {
  void: "#080a0d",
  panel: "#0d1117",
  ink: "#ecf5eb",
  muted: "#8c9a92",
  line: "#273129",
  signal: "#c6ff4a",
};

export default function WaitlistConfirmation({
  confirmUrl,
  siteUrl,
}: WaitlistConfirmationProps) {
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="dark" />
        <meta name="supported-color-schemes" content="dark" />
      </Head>
      <Preview>One click and you’re on the list.</Preview>
      <Tailwind
        config={{ presets: [pixelBasedPreset], theme: { extend: { colors } } }}
      >
        <Body className="m-0 bg-void px-4 py-10 font-sans text-ink">
          <Container className="mx-auto max-w-[480px]">
            <Row>
              <Column className="w-[48px]">
                <Img
                  src={`${siteUrl}/email-logo.png`}
                  width="36"
                  height="36"
                  alt=""
                />
              </Column>
              <Column className="text-[20px] font-semibold tracking-[-0.03em] text-ink">
                AgentCaller<span className="font-normal text-muted">.io</span>
              </Column>
            </Row>

            <Section className="mt-8 rounded-xl border border-solid border-line bg-panel px-6 py-8">
              <Heading
                as="h1"
                className="m-0 text-[28px] leading-[1.2] font-semibold tracking-[-0.02em] text-ink"
              >
                Confirm your email
              </Heading>
              <Text className="mt-4 mb-0 text-[16px] leading-[1.6] text-ink">
                You asked to join the AgentCaller waitlist. Confirm this address
                and we’ll email you when early API access opens.
              </Text>
              <Button
                href={confirmUrl}
                className="mt-6 rounded-md bg-signal px-[18px] py-3 text-[15px] font-semibold text-void"
              >
                Confirm email
              </Button>
              <Text className="mt-6 mb-0 text-[14px] leading-[1.6] text-muted">
                This link expires in 7 days. If you didn’t sign up, ignore this
                email. Your address stays off the list unless you confirm.
              </Text>
            </Section>

            <Text className="mt-6 mb-0 text-[13px] leading-[1.6] text-muted">
              If the button doesn’t work, paste this link into your browser:{" "}
              <Link href={confirmUrl} className="break-all text-signal">
                {confirmUrl}
              </Link>
            </Text>
            <Hr className="my-6 border-t-line" />
            <Text className="m-0 text-[13px] leading-[1.6] text-muted">
              AgentCaller.io · An API for the businesses you still have to call.
            </Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

// The logo loads from the platform's dev server; run `pnpm dev` to see it.
WaitlistConfirmation.PreviewProps = {
  confirmUrl: "http://localhost:3000/waitlist/confirm?token=preview",
  siteUrl: "http://localhost:3000",
} satisfies WaitlistConfirmationProps;

export async function renderWaitlistConfirmation(
  props: WaitlistConfirmationProps,
) {
  const html = await render(<WaitlistConfirmation {...props} />);
  return { html, text: toPlainText(html) };
}
